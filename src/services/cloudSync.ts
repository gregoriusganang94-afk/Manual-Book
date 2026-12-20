import type { User } from 'firebase/auth';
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

const MAX_POINTS = 500;
const MAX_TITLE = 200;
const MAX_CODE = 64;
const MAX_NOTE = 2000;
const MAX_DOC_NAME = 260;
const MAX_DOC_ID = 260;
const MAX_MIME = 100;
const MAX_EMAIL = 200;
const MAX_DISPLAY_NAME = 120;
const MAX_PHOTO_URL = 500;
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
  lastOpenedAt: number;
}

export interface CloudSessionState {
  activeDocId: string | null;
  activeDocName: string | null;
  activePage: number;
  rotation: number;
}

export interface CloudUploadResult {
  storagePath: string | null;
  unavailable: boolean;
  errorMessage?: string;
}

// Deterministic FNV-1a 64-bit-like hash into a Firestore-safe ID (^[a-zA-Z0-9_-]+$)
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
  const key = `doc_${hashStringHex(docId)}`;
  return key.slice(0, 128);
}

export function toSafeAnnKey(annId: string): string {
  const cleaned = annId.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (cleaned.length >= 1 && cleaned.length <= 128 && SAFE_ID_RE.test(cleaned)) {
    return cleaned;
  }
  return `ann_${hashStringHex(annId)}`.slice(0, 128);
}

function clampUnit(n: number | undefined): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, Math.round(n * 100000) / 100000));
}

function normalizeRotation(rot: number): 0 | 90 | 180 | 270 {
  const mod = ((Math.round(rot / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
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

// Track created docs in memory to avoid unnecessary extra getDoc reads on repeated updates
const knownUserBootstrapped = new Set<string>();
const knownDocKeysByUser = new Map<string, Set<string>>();
const knownAnnKeysByUser = new Map<string, Set<string>>();

function getSet(map: Map<string, Set<string>>, uid: string): Set<string> {
  let set = map.get(uid);
  if (!set) {
    set = new Set<string>();
    map.set(uid, set);
  }
  return set;
}

export async function ensureUserBootstrap(user: User): Promise<void> {
  if (knownUserBootstrapped.has(user.uid)) return;

  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  const infoPath = `users/${user.uid}/private/info`;
  const infoRef = doc(db, 'users', user.uid, 'private', 'info');
  const email = (user.email ?? '').slice(0, MAX_EMAIL);
  const displayName = (user.displayName ?? (email.split('@')[0] || 'Teknisi')).slice(0, MAX_DISPLAY_NAME);
  const photoURL = user.photoURL && user.photoURL.length <= MAX_PHOTO_URL ? user.photoURL : undefined;

  if (email.length >= 3) {
    try {
      const infoSnap = await getDoc(infoRef);
      if (!infoSnap.exists()) {
        const createPayload: Record<string, unknown> = {
          ownerId: user.uid,
          email,
          displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (photoURL) createPayload.photoURL = photoURL;
        await setDoc(infoRef, createPayload);
      } else {
        const updatePayload: Record<string, unknown> = {
          email,
          displayName,
          updatedAt: serverTimestamp(),
        };
        if (photoURL) updatePayload.photoURL = photoURL;
        await updateDoc(infoRef, updatePayload);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, infoPath);
    }
  }

  knownUserBootstrapped.add(user.uid);
}

export async function syncSessionToCloud(
  uid: string,
  session: CloudSessionState
): Promise<void> {
  const sessionPath = `users/${uid}/state/session`;
  const sessionRef = doc(db, 'users', uid, 'state', 'session');
  const payload = {
    ownerId: uid,
    activeDocId: session.activeDocId ? session.activeDocId.slice(0, MAX_DOC_ID) : null,
    activeDocName: session.activeDocName ? session.activeDocName.slice(0, MAX_DOC_NAME) : null,
    activePage: clampPage(session.activePage),
    rotation: normalizeRotation(session.rotation),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(sessionRef);
    if (!existing.exists()) {
      await setDoc(sessionRef, payload);
    } else {
      await updateDoc(sessionRef, {
        activeDocId: payload.activeDocId,
        activeDocName: payload.activeDocName,
        activePage: payload.activePage,
        rotation: payload.rotation,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sessionPath);
  }
}

export async function loadSessionFromCloud(uid: string): Promise<CloudSessionState | null> {
  const sessionPath = `users/${uid}/state/session`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'state', 'session'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      activeDocId: typeof data.activeDocId === 'string' ? data.activeDocId : null,
      activeDocName: typeof data.activeDocName === 'string' ? data.activeDocName : null,
      activePage: typeof data.activePage === 'number' ? clampPage(data.activePage) : 1,
      rotation: typeof data.rotation === 'number' ? normalizeRotation(data.rotation) : 0,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, sessionPath);
  }
}

export async function syncDocumentMetaToCloud(
  uid: string,
  meta: Omit<CloudDocumentMeta, 'docKey'>
): Promise<string> {
  const docKey = toSafeDocKey(meta.docId);
  const path = `users/${uid}/documents/${docKey}`;
  const docRef = doc(db, 'users', uid, 'documents', docKey);
  const known = getSet(knownDocKeysByUser, uid);

  const safeName = (meta.name || 'Dokumen').slice(0, MAX_DOC_NAME);
  const safeDocId = meta.docId.slice(0, MAX_DOC_ID);
  const safeMime = (meta.mimeType || (meta.kind === 'pdf' ? 'application/pdf' : 'image/jpeg')).slice(0, MAX_MIME);
  const safeSize = Math.min(500000000, Math.max(0, Math.round(meta.sizeBytes || 0)));
  const safePages = clampPage(meta.pageCount || 1);
  const safeLastOpened = Math.max(0, Math.round(meta.lastOpenedAt || Date.now()));
  const safeStoragePath = meta.storagePath ? meta.storagePath.slice(0, 400) : undefined;

  try {
    let exists = known.has(docKey);
    if (!exists) {
      const snap = await getDoc(docRef);
      exists = snap.exists();
    }

    if (!exists) {
      const createData: Record<string, unknown> = {
        ownerId: uid,
        docKey,
        docId: safeDocId,
        name: safeName,
        kind: meta.kind,
        mimeType: safeMime,
        sizeBytes: safeSize,
        pageCount: safePages,
        hasCloudBlob: Boolean(meta.hasCloudBlob),
        lastOpenedAt: safeLastOpened,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safeStoragePath) createData.storagePath = safeStoragePath;
      await setDoc(docRef, createData);
      known.add(docKey);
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
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  return docKey;
}

export async function deleteDocumentFromCloud(
  uid: string,
  docId: string,
  storagePath?: string
): Promise<void> {
  const docKey = toSafeDocKey(docId);
  const path = `users/${uid}/documents/${docKey}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'documents', docKey));
    getSet(knownDocKeysByUser, uid).delete(docKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }

  if (storagePath) {
    try {
      await deleteObject(ref(storage, storagePath));
    } catch {
      // ignore missing storage object errors
    }
  }
}

export async function loadCloudDocuments(uid: string): Promise<CloudDocumentMeta[]> {
  const path = `users/${uid}/documents`;
  try {
    const q = query(
      collection(db, 'users', uid, 'documents'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const known = getSet(knownDocKeysByUser, uid);
    const items: CloudDocumentMeta[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      known.add(docSnap.id);
      items.push({
        docKey: docSnap.id,
        docId: String(d.docId ?? ''),
        name: String(d.name ?? 'Dokumen'),
        kind: d.kind === 'image' ? 'image' : 'pdf',
        mimeType: String(d.mimeType ?? 'application/pdf'),
        sizeBytes: typeof d.sizeBytes === 'number' ? d.sizeBytes : 0,
        pageCount: typeof d.pageCount === 'number' ? d.pageCount : 1,
        hasCloudBlob: Boolean(d.hasCloudBlob),
        storagePath: typeof d.storagePath === 'string' ? d.storagePath : undefined,
        lastOpenedAt: typeof d.lastOpenedAt === 'number' ? d.lastOpenedAt : 0,
      });
    });
    items.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCloudDocuments(
  uid: string,
  onData: (items: CloudDocumentMeta[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  const path = `users/${uid}/documents`;
  const q = query(
    collection(db, 'users', uid, 'documents'),
    where('ownerId', '==', uid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const known = getSet(knownDocKeysByUser, uid);
      const items: CloudDocumentMeta[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        known.add(docSnap.id);
        items.push({
          docKey: docSnap.id,
          docId: String(d.docId ?? ''),
          name: String(d.name ?? 'Dokumen'),
          kind: d.kind === 'image' ? 'image' : 'pdf',
          mimeType: String(d.mimeType ?? 'application/pdf'),
          sizeBytes: typeof d.sizeBytes === 'number' ? d.sizeBytes : 0,
          pageCount: typeof d.pageCount === 'number' ? d.pageCount : 1,
          hasCloudBlob: Boolean(d.hasCloudBlob),
          storagePath: typeof d.storagePath === 'string' ? d.storagePath : undefined,
          lastOpenedAt: typeof d.lastOpenedAt === 'number' ? d.lastOpenedAt : 0,
        });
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

export async function createAnnotationInCloud(uid: string, ann: Annotation): Promise<void> {
  const annKey = toSafeAnnKey(ann.id);
  const path = `users/${uid}/annotations/${annKey}`;
  const annRef = doc(db, 'users', uid, 'annotations', annKey);
  const known = getSet(knownAnnKeysByUser, uid);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    annKey,
    docId: ann.docId.slice(0, MAX_DOC_ID),
    page: clampPage(ann.page),
    shape: ann.shape,
    category: ann.category,
    color: sanitizeColor(ann.color),
    title: (ann.title ?? '').slice(0, MAX_TITLE),
    note: (ann.note ?? '').slice(0, MAX_NOTE),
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
    known.add(annKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAnnotationInCloud(
  uid: string,
  ann: Annotation,
  mode: 'meta' | 'geometry'
): Promise<void> {
  const annKey = toSafeAnnKey(ann.id);
  const path = `users/${uid}/annotations/${annKey}`;
  const annRef = doc(db, 'users', uid, 'annotations', annKey);
  const known = getSet(knownAnnKeysByUser, uid);

  try {
    if (!known.has(annKey)) {
      const snap = await getDoc(annRef);
      if (!snap.exists()) {
        await createAnnotationInCloud(uid, ann);
        return;
      }
      known.add(annKey);
    }

    if (mode === 'meta') {
      const patch: Record<string, unknown> = {
        title: (ann.title ?? '').slice(0, MAX_TITLE),
        note: (ann.note ?? '').slice(0, MAX_NOTE),
        category: ann.category,
        color: sanitizeColor(ann.color),
        updatedAtMs: Math.max(0, Math.round(ann.updatedAt || Date.now())),
        updatedAt: serverTimestamp(),
      };
      if (typeof ann.code === 'string') patch.code = ann.code.slice(0, MAX_CODE);
      await updateDoc(annRef, patch);
    } else {
      const patch: Record<string, unknown> = {
        page: clampPage(ann.page),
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
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAnnotationFromCloud(uid: string, annId: string): Promise<void> {
  const annKey = toSafeAnnKey(annId);
  const path = `users/${uid}/annotations/${annKey}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'annotations', annKey));
    getSet(knownAnnKeysByUser, uid).delete(annKey);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadCloudAnnotations(uid: string): Promise<Annotation[]> {
  const path = `users/${uid}/annotations`;
  try {
    const q = query(
      collection(db, 'users', uid, 'annotations'),
      where('ownerId', '==', uid),
      limit(500)
    );
    const snap = await getDocs(q);
    const known = getSet(knownAnnKeysByUser, uid);
    const items: Annotation[] = [];
    snap.forEach((docSnap) => {
      known.add(docSnap.id);
      items.push(fromCloudAnnotation(docSnap.data(), docSnap.id));
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeCloudAnnotations(
  uid: string,
  onData: (items: Annotation[]) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  const path = `users/${uid}/annotations`;
  const q = query(
    collection(db, 'users', uid, 'annotations'),
    where('ownerId', '==', uid),
    limit(500)
  );
  return onSnapshot(
    q,
    (snap) => {
      const known = getSet(knownAnnKeysByUser, uid);
      const items: Annotation[] = [];
      snap.forEach((docSnap) => {
        known.add(docSnap.id);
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
  uid: string,
  docId: string,
  file: Blob,
  mimeType: string
): Promise<CloudUploadResult> {
  const docKey = toSafeDocKey(docId);
  const storagePath = `users/${uid}/files/${docKey}`;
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

export async function downloadFileBlobFromCloud(
  storagePath: string
): Promise<Blob> {
  const storageRef = ref(storage, storagePath);
  return getBlob(storageRef);
}

export function resetCloudSyncCache(): void {
  knownUserBootstrapped.clear();
  knownDocKeysByUser.clear();
  knownAnnKeysByUser.clear();
}
