import type jsPDF from 'jspdf';

export const PDF_CHART_SCALE = 1.5;
export const PDF_CHART_JPEG_QUALITY = 0.78;
export const PDF_AVATAR_MAX_PX = 160;
export const PDF_AVATAR_JPEG_QUALITY = 0.78;
export const PDF_IMAGE_COMPRESSION = 'MEDIUM' as const;

export function getOptimizedPdfOptions() {
  return {
    orientation: 'portrait' as const,
    unit: 'mm' as const,
    format: 'a4' as const,
    compress: true,
  };
}

export function createOptimizedPdfDoc(JsPdfCtor: typeof jsPDF): jsPDF {
  return new JsPdfCtor(getOptimizedPdfOptions());
}

/**
 * Converts a rendered chart canvas into a compact JPEG data URL suitable for
 * crisp A4 reading and printing without bloating the PDF with raw PNG bitmaps.
 */
export function canvasToCompressedJpeg(
  sourceCanvas: HTMLCanvasElement,
  quality: number = PDF_CHART_JPEG_QUALITY,
): string {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  if (typeof document !== 'undefined' && width > 0 && height > 0) {
    const flattened = document.createElement('canvas');
    flattened.width = width;
    flattened.height = height;
    const ctx = flattened.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(sourceCanvas, 0, 0);
      return flattened.toDataURL('image/jpeg', quality);
    }
  }
  return sourceCanvas.toDataURL('image/jpeg', quality);
}

/**
 * Resizes and compresses a user avatar image before embedding it into the PDF
 * header so high-resolution or transparent PNG avatars do not add megabytes.
 */
export function imageToOptimizedJpegDataUrl(
  img: HTMLImageElement,
  maxPx: number = PDF_AVATAR_MAX_PX,
  quality: number = PDF_AVATAR_JPEG_QUALITY,
): string | null {
  if (typeof document === 'undefined') return null;
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  if (!naturalWidth || !naturalHeight) return null;

  const scale = Math.min(1, maxPx / Math.max(naturalWidth, naturalHeight));
  const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Match the amber header background so transparent PNG avatars blend cleanly.
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  return canvas.toDataURL('image/jpeg', quality);
}
