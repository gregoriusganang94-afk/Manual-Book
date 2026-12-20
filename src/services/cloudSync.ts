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
  uploadedBy: string;
  lastOpenedAt: number;
}

export interface CloudUploadResult {
  storagePath: string | null;
  unavailable: boolean;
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
      await updateDoc(docRef, updateData);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path, uploadedBy);
  }

  return docKey;
}

export async function deleteDocumentFromCloud(
  docId: string,
  storagePath?: string,
  actorUsername?: string
): Promise<void> {
  const docKey = toSafeDocKey(docId);
  const path = `sharedDocuments/${docKey}`;
  try {
    await deleteDoc(doc(db, 'sharedDocuments', docKey));
    knownDocKeys.delete(docKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path, actorUsername);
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
    shape:
      data.shape === 'pin' ||
      data.shape === 'rect' ||
      data.shape === 'arrow' ||
      data.shape === 'line' ||
      data.shape === 'pen'
        ? data.shape
        : 'pin',
    category:
      data.category === 'info' ||
      data.category === 'warning' ||
      data.category === 'danger' ||
      data.category === 'ok'
        ? data.category
        : 'info',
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

export async function uploadFileBlobToCloud(
  docId: string,
  file: Blob,
  mimeType: string
): Promise<CloudUploadResult> {
  const docKey = toSafeDocKey(docId);
  const storagePath = `shared/files/${docKey}`;
  try {
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, file, {
      contentType: mimeType || 'application/octet-stream',
    });
    return { storagePath, unavailable: false };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const isUnavailable =
      msg.includes('storage/unauthorized') ||
      msg.includes('storage/bucket-not-found') ||
      msg.includes('storage/project-not-found') ||
      msg.includes('404') ||
      msg.includes('403') ||
      msg.toLowerCase().includes('permission');
    return { storagePath: null, unavailable: isUnavailable, errorMessage: msg };
  }
}

export async function downloadFileBlobFromCloud(storagePath: string): Promise<Blob> {
  const storageRef = ref(storage, storagePath);
  return getBlob(storageRef);
}

export function resetCloudSyncCache(): void {
  knownDocKeys.clear();
  knownAnnKeys.clear();
}
