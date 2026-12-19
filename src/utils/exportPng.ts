import { Annotation } from '../types/doc';

/**
 * Exports the currently rendered source element (HTMLImageElement or HTMLCanvasElement)
 * together with its visible annotations flattened into a single downloadable PNG.
 */
export async function exportAnnotatedPng(options: {
  sourceEl: HTMLImageElement | HTMLCanvasElement;
  filename: string;
  page: number;
  rotation: number;
  annotations: Annotation[];
  showAnnotations: boolean;
}): Promise<void> {
  const { sourceEl, filename, page, rotation, annotations, showAnnotations } = options;

  const srcW =
    sourceEl instanceof HTMLCanvasElement
      ? sourceEl.width
      : sourceEl.naturalWidth || sourceEl.width || 1200;
  const srcH =
    sourceEl instanceof HTMLCanvasElement
      ? sourceEl.height
      : sourceEl.naturalHeight || sourceEl.height || 900;

  // Upscale small sources so exported pin labels stay crisp
  const minLongEdge = 1600;
  const longEdge = Math.max(srcW, srcH);
  const scaleFactor = longEdge < minLongEdge ? minLongEdge / longEdge : 1;

  const drawW = Math.round(srcW * scaleFactor);
  const drawH = Math.round(srcH * scaleFactor);
  const rotNorm = ((rotation % 360) + 360) % 360;
  const swapped = rotNorm === 90 || rotNorm === 270;

  const canvas = document.createElement('canvas');
  canvas.width = swapped ? drawH : drawW;
  canvas.height = swapped ? drawW : drawH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context tidak tersedia');

  // White paper background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotNorm * Math.PI) / 180);
  ctx.translate(-drawW / 2, -drawH / 2);

  // Draw base document image/PDF page
  ctx.drawImage(sourceEl, 0, 0, drawW, drawH);

  // Draw annotations in unrotated document coordinates
  if (showAnnotations) {
    const strokeBase = Math.max(2.5, Math.min(drawW, drawH) * 0.0032);
    let pinIndex = 0;

    for (const ann of annotations) {
      const color = ann.color || '#1D4ED8';
      ctx.save();

      if (ann.shape === 'rect' && ann.x != null && ann.y != null && ann.w != null && ann.h != null) {
        const rx = ann.x * drawW;
        const ry = ann.y * drawH;
        const rw = ann.w * drawW;
        const rh = ann.h * drawH;
        ctx.fillStyle = hexToRgba(color, 0.14);
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = color;
        ctx.lineWidth = strokeBase;
        ctx.strokeRect(rx, ry, rw, rh);

        const label = ann.code ? `${ann.code} · ${ann.title}` : ann.title;
        drawTagLabel(ctx, rx, Math.max(24, ry - 8), label, color, strokeBase * 4.2);
      } else if (ann.shape === 'arrow' && ann.x != null && ann.y != null && ann.x2 != null && ann.y2 != null) {
        const x1 = ann.x * drawW;
        const y1 = ann.y * drawH;
        const x2 = ann.x2 * drawW;
        const y2 = ann.y2 * drawH;
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = strokeBase * 1.15;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = strokeBase * 5.2;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();

        const label = ann.code ? `${ann.code}` : ann.title;
        if (label) drawTagLabel(ctx, x1, y1 - 8, label, color, strokeBase * 3.8);
      } else if (ann.shape === 'line' && ann.x != null && ann.y != null && ann.x2 != null && ann.y2 != null) {
        ctx.strokeStyle = color;
        ctx.lineWidth = strokeBase * 1.1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ann.x * drawW, ann.y * drawH);
        ctx.lineTo(ann.x2 * drawW, ann.y2 * drawH);
        ctx.stroke();
      } else if (ann.shape === 'pen' && ann.points && ann.points.length > 1) {
        ctx.strokeStyle = hexToRgba(color, 0.85);
        ctx.lineWidth = strokeBase * 1.4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(ann.points[0].x * drawW, ann.points[0].y * drawH);
        for (let i = 1; i < ann.points.length; i++) {
          ctx.lineTo(ann.points[i].x * drawW, ann.points[i].y * drawH);
        }
        ctx.stroke();
      } else if (ann.shape === 'pin' && ann.x != null && ann.y != null) {
        pinIndex += 1;
        const px = ann.x * drawW;
        const py = ann.y * drawH;
        const radius = Math.max(14, Math.min(drawW, drawH) * 0.017);

        // Pin circle
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = strokeBase * 0.9;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();

        // Pin number
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 ${Math.round(radius * 1.05)}px "Plus Jakarta Sans", Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(pinIndex), px, py + 1);

        // Compact label next to pin
        const label = ann.code ? `${ann.code}` : ann.title.slice(0, 18);
        if (label) {
          drawTagLabel(ctx, px + radius + 6, py + radius * 0.35, label, color, Math.round(radius * 0.9));
        }
      }

      ctx.restore();
    }
  }

  ctx.restore();

  const dataUrl = canvas.toDataURL('image/png');
  const baseName = filename.replace(/\.[^.]+$/, '');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${baseName}_hal${page}_anotasi.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function drawTagLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  color: string,
  fontSize: number
) {
  const size = Math.max(12, Math.round(fontSize));
  ctx.font = `600 ${size}px "Plus Jakarta Sans", Arial, sans-serif`;
  const metrics = ctx.measureText(text);
  const padX = Math.round(size * 0.55);
  const padY = Math.round(size * 0.3);
  const boxW = metrics.width + padX * 2;
  const boxH = size + padY * 2;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y - boxH, boxW, boxH, 4);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y - boxH / 2 + 1);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
