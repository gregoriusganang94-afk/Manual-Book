export type FileKind = 'pdf' | 'image';

export type AnnotationTool = 'select' | 'pin' | 'rect' | 'arrow' | 'line' | 'pen';

export type AnnotationCategory = 'info' | 'warning' | 'danger' | 'ok';

export type AnnotationShape = 'pin' | 'rect' | 'arrow' | 'line' | 'pen';

export interface NormalizedPoint {
  x: number; // 0..1 relative to unrotated document width
  y: number; // 0..1 relative to unrotated document height
}

export interface Annotation {
  id: string;
  docId: string;
  page: number; // 1-indexed
  shape: AnnotationShape;
  category: AnnotationCategory;
  color: string;
  title: string;
  code?: string; // e.g. KM1, Q1, X1:14, BT40
  note: string;
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  updatedBy?: string;
  // Geometry normalized 0..1 relative to unrotated sheet dimensions
  x?: number; // pin anchor or rect left
  y?: number; // pin anchor or rect top
  w?: number; // rect width
  h?: number; // rect height
  x2?: number; // arrow/line end x
  y2?: number; // arrow/line end y
  points?: NormalizedPoint[]; // freehand pen points
}

export interface DocBookmark {
  group: string;
  label: string;
  page: number;
}

export interface DocFile {
  id: string;
  name: string;
  relativePath: string;
  subfolder: string; // '' if root
  kind: FileKind;
  mimeType: string;
  sizeBytes: number;
  url: string; // object URL or bundled asset URL
  pageCount: number;
  width?: number;
  height?: number;
  isSample?: boolean;
  file?: File;
  thumbnailUrl?: string;
  bookmarks?: DocBookmark[];
}

export type FileFilter = 'all' | 'pdf' | 'image';

export type CategoryFilter = 'all' | AnnotationCategory;

export const CATEGORY_META: Record<
  AnnotationCategory,
  { label: string; color: string; bgLight: string; textLight: string; bgDark: string; textDark: string }
> = {
  info: {
    label: 'Info / Kabel',
    color: '#1D4ED8',
    bgLight: 'bg-blue-50',
    textLight: 'text-blue-700',
    bgDark: 'dark:bg-blue-950/60',
    textDark: 'dark:text-blue-300',
  },
  warning: {
    label: 'Perhatian',
    color: '#D97706',
    bgLight: 'bg-amber-50',
    textLight: 'text-amber-800',
    bgDark: 'dark:bg-amber-950/60',
    textDark: 'dark:text-amber-300',
  },
  danger: {
    label: 'Bahaya / Cek',
    color: '#DC2626',
    bgLight: 'bg-red-50',
    textLight: 'text-red-700',
    bgDark: 'dark:bg-red-950/60',
    textDark: 'dark:text-red-300',
  },
  ok: {
    label: 'Normal / OK',
    color: '#16A34A',
    bgLight: 'bg-emerald-50',
    textLight: 'text-emerald-700',
    bgDark: 'dark:bg-emerald-950/60',
    textDark: 'dark:text-emerald-300',
  },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getAnnotationFocusPoint(a: Annotation): NormalizedPoint {
  if (a.shape === 'rect') {
    return {
      x: (a.x ?? 0) + (a.w ?? 0) / 2,
      y: (a.y ?? 0) + (a.h ?? 0) / 2,
    };
  }
  if (a.shape === 'arrow' || a.shape === 'line') {
    return {
      x: ((a.x ?? 0) + (a.x2 ?? a.x ?? 0)) / 2,
      y: ((a.y ?? 0) + (a.y2 ?? a.y ?? 0)) / 2,
    };
  }
  if (a.shape === 'pen' && a.points && a.points.length > 0) {
    const sum = a.points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / a.points.length, y: sum.y / a.points.length };
  }
  return { x: a.x ?? 0.5, y: a.y ?? 0.5 };
}
