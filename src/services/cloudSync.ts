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
  deleteObject,
  getBlob,
  ref,
  uploadBytes,
} from 'firebase/storage';
import type { Annotation, FileKind, NormalizedPoint } from '../types/doc';
import {
  db,
  handleFirestoreError,
  OperationType,
  storage,
} from '../lib/firebase';
import { normalizeUsername, USERNAME_RE } from './authAccounts';

const MAX_POINTS = 500;
const MAX_TITLE = 200;
const MAX_CODE = 64;
const MAX_NOTE = 2000;
const MAX_DOC_NAME = 260;
const MAX_DOC_ID = 260;
const MAX_MIME = 100;
const MAX_PAGE = 50000;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;

// Immutable chunked Firestore fallback when Firebase Storage is unavailable.
// 450 KB raw binary encodes to ~600 KB base64, safely below Firestore's 1 MiB doc cap.
const CHUNK_RAW_BYTES = 450 * 1024;
export const MAX_FIRESTORE_CHUNKS = 20;
export const MAX_FIRESTORE_FILE_BYTES = CHUNK_RAW_BYTES * MAX_FIRESTORE_CHUNKS;
const FIRESTORE_PATH_PREFIX = 'firestore:';

export type CloudStorageBackend = 'storage' | 'firestore';

export interface CloudDocumentMeta {
  docKey: string;
  docId: string;
  name: string;
  kind: FileKind;
  mimeType: string;
  sizeBytes: number;
  pageCount: number;
  hasCloudBlob: boolean;
  storagePath?: string;
  storageBackend?: CloudStorageBackend;
  chunkCount?: number;
  uploadedBy: string;
  lastOpenedAt: number;
}

export interface CloudUploadResult {
  storagePath: string | null;
  storageBackend?: CloudStorageBackend;
  chunkCount?: number;
  storageUnavailable: boolean;
  tooLargeForFallback?: boolean;
  errorMessage?: string;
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

export function toSafeDocKey(docId: string): string {
  return `doc_${hashStringHex(docId)}`.slice(0, 128);
}

export function toSafeAnnKey(annId: string): string {
  const cleaned = annId.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (cleaned.length >= 1 && cleaned.length <= 128 && SAFE_ID_RE.test(cleaned)) {
    return cleaned;
  }
  return `ann_${hashStringHex(annId)}`.slice(0, 128);
}

function toChunkKey(docKey: string, index: number): string {
  return `${docKey}_${index}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  const sliceSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const chunk = bytes.subarray(i, Math.min(i + sliceSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function safeUsername(raw?: string): string {
  const u = normalizeUsername(raw || 'admin');
  if (u.length >= 3 && u.length <= 32 && USERNAME_RE.test(u)) return u;
  return 'admin';
}

function clampUnit(n: number | undefined): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, Math.round(n * 100000) / 100000));
}

function clampPage(page: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(MAX_PAGE, Math.max(1, Math.round(page)));
}

function sanitizePoints(points?: NormalizedPoint[]): NormalizedPoint[] | undefined {
  if (!points || points.length === 0) return undefined;
  let list = points;
  if (list.length > MAX_POINTS) {
    const step = (list.length - 1) / (MAX_POINTS - 1);
    const sampled: NormalizedPoint[] = [];
    for (let i = 0; i < MAX_POINTS; i += 1) {
      sampled.push(list[Math.round(i * step)]);
    }
    list = sampled;
  }
  return list.map((p) => ({ x: clampUnit(p.x), y: clampUnit(p.y) }));
}

function sanitizeColor(color: string): string {
  return HEX_COLOR_RE.test(color) ? color : '#1D4ED8';
}

function sanitizeShape(shape: unknown): Annotation['shape'] {
  return shape === 'pin' ||
    shape === 'rect' ||
    shape === 'arrow' ||
    shape === 'line' ||
    shape === 'pen'
    ? shape
    : 'pin';
}

function sanitizeCategory(category: unknown): Annotation['category'] {
  return category === 'info' ||
    category === 'warning' ||
    category === 'danger' ||
    category === 'ok'
    ? category
    : 'info';
}

const knownDocKeys = new Set<string>();
const knownAnnKeys = new Set<string>();

function toDocMeta(d: Record<string, unknown>, docKey: string): CloudDocumentMeta {
  const backend: CloudStorageBackend | undefined =
    d.storageBackend === 'firestore'
      ? 'firestore'
      : d.storageBackend === 'storage'
        ? 'storage'
        : undefined;
  const chunkCount =
    typeof d.chunkCount === 'number' && Number.isFinite(d.chunkCount)
      ? Math.max(0, Math.min(MAX_FIRESTORE_CHUNKS, Math.round(d.chunkCount)))
      : undefined;

  return {
    docKey,
    docId: String(d.docId ?? ''),
    name: String(d.name ?? 'Dokumen'),
    kind: d.kind === 'image' ? 'image' : 'pdf',
    mimeType: String(d.mimeType ?? 'application/pdf'),
    sizeBytes: typeof d.sizeBytes === 'number' ? d.sizeBytes : 0,
    pageCount: typeof d.pageCount === 'number' ? d.pageCount : 1,
    hasCloudBlob: Boolean(d.hasCloudBlob),
    storagePath: typeof d.storagePath === 'string' ? d.storagePath : undefined,
    storageBackend: backend,
    chunkCount,
    uploadedBy: typeof d.uploadedBy === 'string' ? d.uploadedBy : 'admin',
    lastOpenedAt: typeof d.lastOpenedAt === 'number' ? d.lastOpenedAt : 0,
  };
}

export async function syncDocumentMetaToCloud(
  meta: Omit<CloudDocumentMeta, 'docKey'>
): Promise<string> {
  const docKey = toSafeDocKey(meta.docId);
  const path = `sharedDocuments/${docKey}`;
  const docRef = doc(db, 'sharedDocuments', docKey);

  const safeName = (meta.name || 'Dokumen').slice(0, MAX_DOC_NAME);
  const safeDocId = meta.docId.slice(0, MAX_DOC_ID);
  const safeMime = (
    meta.mimeType || (meta.kind === 'pdf' ? 'application/pdf' : 'image/jpeg')
  ).slice(0, MAX_MIME);
  const safeSize = Math.min(500000000, Math.max(0, Math.round(meta.sizeBytes || 0)));
  const safePages = clampPage(meta.pageCount || 1);
  const safeLastOpened = Math.max(0, Math.round(meta.lastOpenedAt || Date.now()));
  const safeStoragePath = meta.storagePath ? meta.storagePath.slice(0, 400) : undefined;
  const safeBackend: CloudStorageBackend | undefined =
    meta.storageBackend === 'firestore' || meta.storageBackend === 'storage'
      ? meta.storageBackend
      : undefined;
  const safeChunkCount =
    typeof meta.chunkCount === 'number' && Number.isFinite(meta.chunkCount)
      ? Math.max(0, Math.min(MAX_FIRESTORE_CHUNKS, Math.round(meta.chunkCount)))
      : undefined;
  const uploadedBy = safeUsername(meta.uploadedBy);

  try {
    let exists = knownDocKeys.has(docKey);
    if (!exists) {
      const snap = await getDoc(docRef);
      exists = snap.exists();
    }

    if (!exists) {
      const createData: Record<string, unknown> = {
        docKey,
        docId: safeDocId,
        name: safeName,
        kind: meta.kind,
        mimeType: safeMime,
        sizeBytes: safeSize,
        pageCount: safePages,
        hasCloudBlob: Boolean(meta.hasCloudBlob),
        uploadedBy,
        lastOpenedAt: safeLastOpened,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeStoragePath) createData.storagePath = safeStoragePath;
      if (safeBackend) createData.storageBackend = safeBackend;
      if (safeChunkCount !== undefined) createData.chunkCount = safeChunkCount;
      await setDoc(docRef, createData);
      knownDocKeys.add(docKey);
    } else {
      const updateData: Record<string, unknown> = {
        name: safeName,
        pageCount: safePages,
        hasCloudBlob: Boolean(meta.hasCloudBlob),
        lastOpenedAt: safeLastOpened,
        updatedAt: serverTimestamp(),
      };
      if (safeStoragePath) updateData.storagePath = safeStoragePath;
      if (safeBackend) updateData.storageBackend = safeBackend;
      if (safeChunkCount !== undefined) updateData.chunkCount = safeChunkCount;
      await updateDoc(docRef, updateData);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path, uploadedBy);
  }

  return docKey;
}

async function deleteChunksFromFirestore(docKey: string, chunkCount: number): Promise<void> {
  const count = Math.max(0, Math.min(MAX_FIRESTORE_CHUNKS, Math.round(chunkCount)));
  const tasks: Promise<void>[] = [];
  for (let i = 0; i < count; i += 1) {
    const chunkKey = toChunkKey(docKey, i);
    tasks.push(
      deleteDoc(doc(db, 'sharedFileChunks', chunkKey)).catch(() => {
        // ignore missing chunks during cleanup
      })
    );
  }
  await Promise.all(tasks);
}

export async function deleteDocumentFromCloud(
  docId: string,
  storagePath?: string,
  actorUsername?: string,
  storageBackend?: CloudStorageBackend,
  chunkCount?: number
): Promise<void> {
  const docKey = toSafeDocKey(docId);
  const path = `sharedDocuments/${docKey}`;
  try {
    await deleteDoc(doc(db, 'sharedDocuments', docKey));
    knownDocKeys.delete(docKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path, actorUsername);
  }

  if (
    storageBackend === 'firestore' ||
    storagePath?.startsWith(FIRESTORE_PATH_PREFIX) ||
    (chunkCount && chunkCount > 0)
  ) {
    await deleteChunksFromFirestore(docKey, chunkCount || MAX_FIRESTORE_CHUNKS);
    return;
  }

  if (storagePath) {
    try {
      await deleteObject(ref(storage, storagePath));
    } catch {
      // ignore missing storage object errors
    }
  }
}

export async function loadCloudDocuments(): Promise<CloudDocumentMeta[]> {
  const path = 'sharedDocuments';
  try {
    const q = query(
      collection(db, 'sharedDocuments'),
      where('kind', 'in', ['pdf', 'image']),
      limit(200)
    );
    const snap = await getDocs(q);
    const items: CloudDocumentMeta[] = [];
    snap.forEach((docSnap) => {
      knownDocKeys.add(docSnap.id);
      items.push(toDocMeta(docSnap.data(), docSnap.id));
    });
    items.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCloudDocuments(
  onData: (items: CloudDocumentMeta[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  const path = 'sharedDocuments';
  const q = query(
    collection(db, 'sharedDocuments'),
    where('kind', 'in', ['pdf', 'image']),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: CloudDocumentMeta[] = [];
      snap.forEach((docSnap) => {
        knownDocKeys.add(docSnap.id);
        items.push(toDocMeta(docSnap.data(), docSnap.id));
      });
      items.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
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

function fromCloudAnnotation(data: Record<string, unknown>, fallbackId: string): Annotation {
  return {
    id: fallbackId,
    docId: String(data.docId ?? ''),
    page: typeof data.page === 'number' ? data.page : 1,
    shape: sanitizeShape(data.shape),
    category: sanitizeCategory(data.category),
    color: typeof data.color === 'string' ? data.color : '#1D4ED8',
    title: typeof data.title === 'string' ? data.title : '',
    code: typeof data.code === 'string' ? data.code : undefined,
    note: typeof data.note === 'string' ? data.note : '',
    createdAt: typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now(),
    updatedAt: typeof data.updatedAtMs === 'number' ? data.updatedAtMs : Date.now(),
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : 'admin',
    updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : 'admin',
    x: typeof data.x === 'number' ? data.x : undefined,
    y: typeof data.y === 'number' ? data.y : undefined,
    w: typeof data.w === 'number' ? data.w : undefined,
    h: typeof data.h === 'number' ? data.h : undefined,
    x2: typeof data.x2 === 'number' ? data.x2 : undefined,
    y2: typeof data.y2 === 'number' ? data.y2 : undefined,
    points: Array.isArray(data.points)
      ? (data.points as NormalizedPoint[])
      : undefined,
  };
}

export async function createAnnotationInCloud(
  ann: Annotation,
  actorUsername: string
): Promise<void> {
  const annKey = toSafeAnnKey(ann.id);
  const path = `sharedAnnotations/${annKey}`;
  const annRef = doc(db, 'sharedAnnotations', annKey);
  const author = safeUsername(ann.createdBy || actorUsername);

  const payload: Record<string, unknown> = {
    annKey,
    docId: ann.docId.slice(0, MAX_DOC_ID),
    page: clampPage(ann.page),
    shape: sanitizeShape(ann.shape),
    category: sanitizeCategory(ann.category),
    color: sanitizeColor(ann.color),
    title: (ann.title ?? '').slice(0, MAX_TITLE),
    note: (ann.note ?? '').slice(0, MAX_NOTE),
    createdBy: author,
    updatedBy: safeUsername(actorUsername),
    createdAtMs: Math.max(0, Math.round(ann.createdAt || Date.now())),
    updatedAtMs: Math.max(0, Math.round(ann.updatedAt || Date.now())),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof ann.code === 'string') payload.code = ann.code.slice(0, MAX_CODE);
  if (typeof ann.x === 'number') payload.x = clampUnit(ann.x);
  if (typeof ann.y === 'number') payload.y = clampUnit(ann.y);
  if (typeof ann.w === 'number') payload.w = clampUnit(ann.w);
  if (typeof ann.h === 'number') payload.h = clampUnit(ann.h);
  if (typeof ann.x2 === 'number') payload.x2 = clampUnit(ann.x2);
  if (typeof ann.y2 === 'number') payload.y2 = clampUnit(ann.y2);
  const pts = sanitizePoints(ann.points);
  if (pts) payload.points = pts;

  try {
    await setDoc(annRef, payload);
    knownAnnKeys.add(annKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path, actorUsername);
  }
}

export async function updateAnnotationInCloud(
  ann: Annotation,
  mode: 'meta' | 'geometry',
  actorUsername: string
): Promise<void> {
  const annKey = toSafeAnnKey(ann.id);
  const path = `sharedAnnotations/${annKey}`;
  const annRef = doc(db, 'sharedAnnotations', annKey);
  const updater = safeUsername(actorUsername);

  try {
    if (!knownAnnKeys.has(annKey)) {
      const snap = await getDoc(annRef);
      if (!snap.exists()) {
        await createAnnotationInCloud(ann, updater);
        return;
      }
      knownAnnKeys.add(annKey);
    }

    if (mode === 'meta') {
      const patch: Record<string, unknown> = {
        title: (ann.title ?? '').slice(0, MAX_TITLE),
        note: (ann.note ?? '').slice(0, MAX_NOTE),
        category: sanitizeCategory(ann.category),
        color: sanitizeColor(ann.color),
        updatedBy: updater,
        updatedAtMs: Math.max(0, Math.round(ann.updatedAt || Date.now())),
        updatedAt: serverTimestamp(),
      };
      if (typeof ann.code === 'string') patch.code = ann.code.slice(0, MAX_CODE);
      await updateDoc(annRef, patch);
    } else {
      const patch: Record<string, unknown> = {
        page: clampPage(ann.page),
        updatedBy: updater,
        updatedAtMs: Math.max(0, Math.round(ann.updatedAt || Date.now())),
        updatedAt: serverTimestamp(),
      };
      if (typeof ann.x === 'number') patch.x = clampUnit(ann.x);
      if (typeof ann.y === 'number') patch.y = clampUnit(ann.y);
      if (typeof ann.w === 'number') patch.w = clampUnit(ann.w);
      if (typeof ann.h === 'number') patch.h = clampUnit(ann.h);
      if (typeof ann.x2 === 'number') patch.x2 = clampUnit(ann.x2);
      if (typeof ann.y2 === 'number') patch.y2 = clampUnit(ann.y2);
      const pts = sanitizePoints(ann.points);
      if (pts) patch.points = pts;
      await updateDoc(annRef, patch);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path, updater);
  }
}

export async function deleteAnnotationFromCloud(
  annId: string,
  actorUsername?: string
): Promise<void> {
  const annKey = toSafeAnnKey(annId);
  const path = `sharedAnnotations/${annKey}`;
  try {
    await deleteDoc(doc(db, 'sharedAnnotations', annKey));
    knownAnnKeys.delete(annKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path, actorUsername);
  }
}

export async function loadCloudAnnotations(): Promise<Annotation[]> {
  const path = 'sharedAnnotations';
  try {
    const q = query(
      collection(db, 'sharedAnnotations'),
      where('shape', 'in', ['pin', 'rect', 'arrow', 'line', 'pen']),
      limit(500)
    );
    const snap = await getDocs(q);
    const items: Annotation[] = [];
    snap.forEach((docSnap) => {
      knownAnnKeys.add(docSnap.id);
      items.push(fromCloudAnnotation(docSnap.data(), docSnap.id));
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCloudAnnotations(
  onData: (items: Annotation[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  const path = 'sharedAnnotations';
  const q = query(
    collection(db, 'sharedAnnotations'),
    where('shape', 'in', ['pin', 'rect', 'arrow', 'line', 'pen']),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: Annotation[] = [];
      snap.forEach((docSnap) => {
        knownAnnKeys.add(docSnap.id);
        items.push(fromCloudAnnotation(docSnap.data(), docSnap.id));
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

async function uploadChunksToFirestore(
  docKey: string,
  file: Blob
): Promise<{ storagePath: string; storageBackend: CloudStorageBackend; chunkCount: number }> {
  const buffer = new Uint8Array(await file.arrayBuffer());
  const totalChunks = Math.max(1, Math.ceil(buffer.length / CHUNK_RAW_BYTES));

  for (let i = 0; i < totalChunks; i += 1) {
    const chunkKey = toChunkKey(docKey, i);
    const chunkRef = doc(db, 'sharedFileChunks', chunkKey);
    // Chunks are immutable; skip re-writing if already uploaded
    const existingSnap = await getDoc(chunkRef);
    if (existingSnap.exists()) continue;

    const start = i * CHUNK_RAW_BYTES;
    const end = Math.min(start + CHUNK_RAW_BYTES, buffer.length);
    const encoded = bytesToBase64(buffer.subarray(start, end));

    await setDoc(chunkRef, {
      chunkKey,
      docKey,
      index: i,
      totalChunks,
      data: encoded,
      createdAt: serverTimestamp(),
    });
  }

  return {
    storagePath: `${FIRESTORE_PATH_PREFIX}${docKey}`,
    storageBackend: 'firestore',
    chunkCount: totalChunks,
  };
}

async function downloadChunksFromFirestore(
  docKey: string,
  chunkCount: number,
  mimeType: string
): Promise<Blob> {
  const count = Math.max(1, Math.min(MAX_FIRESTORE_CHUNKS, Math.round(chunkCount)));
  const parts: BlobPart[] = new Array(count);

  const batchSize = 4;
  for (let start = 0; start < count; start += batchSize) {
    const end = Math.min(start + batchSize, count);
    const batchPromises: Promise<void>[] = [];
    for (let i = start; i < end; i += 1) {
      const idx = i;
      batchPromises.push(
        (async () => {
          const chunkKey = toChunkKey(docKey, idx);
          const snap = await getDoc(doc(db, 'sharedFileChunks', chunkKey));
          if (!snap.exists()) {
            throw new Error(`Bagian file ${idx + 1}/${count} tidak ditemukan di cloud.`);
          }
          const raw = snap.data().data;
          if (typeof raw !== 'string' || !raw) {
            throw new Error(`Data bagian file ${idx + 1}/${count} tidak valid.`);
          }
          const decoded = base64ToBytes(raw);
          parts[idx] = decoded.buffer.slice(
            decoded.byteOffset,
            decoded.byteOffset + decoded.byteLength
          ) as ArrayBuffer;
        })()
      );
    }
    await Promise.all(batchPromises);
  }

  return new Blob(parts, { type: mimeType || 'application/octet-stream' });
}

export async function uploadFileBlobToCloud(
  docId: string,
  file: Blob,
  mimeType: string,
  skipFirebaseStorage = false
): Promise<CloudUploadResult> {
  const docKey = toSafeDocKey(docId);
  let storageUnavailable = skipFirebaseStorage;

  if (!skipFirebaseStorage) {
    const storagePath = `shared/files/${docKey}`;
    try {
      const storageRef = ref(storage, storagePath);
      await uploadBytes(storageRef, file, {
        contentType: mimeType || 'application/octet-stream',
      });
      return {
        storagePath,
        storageBackend: 'storage',
        chunkCount: 0,
        storageUnavailable: false,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      storageUnavailable =
        msg.includes('storage/unauthorized') ||
        msg.includes('storage/bucket-not-found') ||
        msg.includes('storage/project-not-found') ||
        msg.includes('404') ||
        msg.includes('403') ||
        msg.toLowerCase().includes('permission');
    }
  }

  // Fallback: store bounded immutable chunks in Firestore so other accounts can open & read
  if (file.size === 0 || file.size > MAX_FIRESTORE_FILE_BYTES) {
    return {
      storagePath: null,
      storageUnavailable,
      tooLargeForFallback: file.size > MAX_FIRESTORE_FILE_BYTES,
      errorMessage:
        file.size > MAX_FIRESTORE_FILE_BYTES
          ? 'Ukuran file melebihi batas unggah cloud (8,7 MB).'
          : 'File kosong.',
    };
  }

  try {
    const res = await uploadChunksToFirestore(docKey, file);
    return {
      ...res,
      storageUnavailable,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      storagePath: null,
      storageUnavailable,
      errorMessage: msg,
    };
  }
}

export async function downloadFileBlobFromCloud(meta: CloudDocumentMeta): Promise<Blob> {
  const isFirestoreBacked =
    meta.storageBackend === 'firestore' ||
    Boolean(meta.storagePath?.startsWith(FIRESTORE_PATH_PREFIX));

  if (isFirestoreBacked) {
    const docKey = meta.storagePath?.startsWith(FIRESTORE_PATH_PREFIX)
      ? meta.storagePath.slice(FIRESTORE_PATH_PREFIX.length)
      : meta.docKey || toSafeDocKey(meta.docId);
    if (!meta.chunkCount || meta.chunkCount < 1) {
      throw new Error('Metadata bagian file cloud tidak lengkap.');
    }
    return downloadChunksFromFirestore(docKey, meta.chunkCount, meta.mimeType);
  }

  if (!meta.storagePath) {
    throw new Error('Lokasi file cloud belum tersedia.');
  }
  const storageRef = ref(storage, meta.storagePath);
  return getBlob(storageRef);
}

export function resetCloudSyncCache(): void {
  knownDocKeys.clear();
  knownAnnKeys.clear();
}
