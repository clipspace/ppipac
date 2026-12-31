/**
 * core/image-optimize.js — downscale + compress photos in the browser before
 * uploading (saves mobile data on slow connections). No dependencies.
 *
 *   const out = await compressImage(file, { dataSaver: true });
 *   // out = { blob, width, height, originalSize, size, ratio, mimeType, skipped? }
 *
 * Defaults adapt to data saver:
 *   normal      max 1280 px · quality 0.75
 *   data saver  max 720 px  · quality 0.5
 * If the compressed file is not smaller than the original, the original blob
 * is returned unchanged (ratio 1).
 *
 * Helpers: uploadCompressionPlan(), formatBytes(), compressImage().
 */

import { dataSaverPolicy, isDataSaver } from './data-saver.js';
import { emit } from './dom.js';

/** Compression plan derived from the current data-saver policy. */
export function uploadCompressionPlan(policy = dataSaverPolicy()) {
  const on = !!(policy && policy.enabled);
  return {
    maxWidth: policy?.uploadMaxWidth ?? (on ? 720 : 1280),
    maxHeight: policy?.uploadMaxWidth ?? (on ? 720 : 1280),
    quality: policy?.uploadQuality ?? (on ? 0.5 : 0.75),
    mimeType: 'image/jpeg',
    dataSaver: on,
  };
}

/** Human readable bytes ("1.8 MB", "420 KB"). */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function canvasSupported() {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    return !!(c && typeof c.getContext === 'function' && typeof c.toBlob === 'function');
  } catch (_) { return false; }
}

async function decodeBitmap(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob); } catch (_) { /* fall through */ }
  }
  if (typeof Image === 'undefined' || typeof URL === 'undefined') return null;
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = url;
    });
    return { source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height, close: () => URL.revokeObjectURL(url) };
  } catch (_) {
    URL.revokeObjectURL(url);
    return null;
  }
}

/**
 * Resize + re-encode an image blob.
 *
 * @param {Blob|File} file
 * @param {object} [opts]
 * @param {number} [opts.maxWidth] defaults from policy
 * @param {number} [opts.maxHeight] defaults from policy
 * @param {number} [opts.quality=0.75] 0..1
 * @param {string} [opts.mimeType='image/jpeg']
 * @param {boolean} [opts.dataSaver] defaults to live state
 * @returns {Promise<{blob: Blob, width:number, height:number, originalSize:number, size:number, ratio:number, mimeType:string, skipped?:boolean, reason?:string}>}
 */
export async function compressImage(file, opts = {}) {
  if (!file || typeof file.size !== 'number') throw new TypeError('compressImage(file) needs a Blob or File');
  const originalSize = file.size;
  const saver = opts.dataSaver !== undefined ? !!opts.dataSaver : isDataSaver();
  const plan = uploadCompressionPlan({ ...dataSaverPolicy(), enabled: saver });
  const maxWidth = opts.maxWidth ?? plan.maxWidth;
  const maxHeight = opts.maxHeight ?? plan.maxHeight;
  const quality = Math.min(1, Math.max(0.1, opts.quality ?? plan.quality));
  const mimeType = opts.mimeType || plan.mimeType;
  const passthrough = (reason) => ({ blob: file, width: 0, height: 0, originalSize, size: originalSize, ratio: 1, mimeType: file.type || mimeType, skipped: true, reason });

  const isImage = /^image\//.test(file.type || '');
  if (!isImage && !opts.force) return passthrough('not-image');
  if (!canvasSupported()) return passthrough('no-canvas');

  let bitmap = null;
  try { bitmap = await decodeBitmap(file); } catch (_) { bitmap = null; }
  if (!bitmap) return passthrough('decode-failed');
  const srcW = bitmap.width || bitmap.source?.naturalWidth || 1;
  const srcH = bitmap.height || bitmap.source?.naturalHeight || 1;
  const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) { bitmap.close?.(); return passthrough('no-context'); }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap.source || bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mimeType, quality));
  if (!blob) return passthrough('encode-failed');
  const useOriginal = blob.size >= originalSize && !opts.alwaysReencode;
  const finalBlob = useOriginal ? file : blob;
  const out = {
    blob: finalBlob,
    width: useOriginal ? srcW : w,
    height: useOriginal ? srcH : h,
    originalSize,
    size: finalBlob.size,
    ratio: originalSize ? finalBlob.size / originalSize : 1,
    mimeType: finalBlob.type || mimeType,
    skipped: false,
  };
  if (!useOriginal) {
    emit(typeof document !== 'undefined' ? document : null, 'orbit:image:compressed', {
      originalSize, size: out.size, ratio: out.ratio, width: out.width, height: out.height, dataSaver: saver,
    });
  }
  return out;
}

/** Convenience: return only the compressed Blob (falls back to the original). */
export async function compressImageBlob(file, opts) {
  const out = await compressImage(file, opts);
  return out.blob;
}

/** True when the current environment can actually re-encode images. */
export function canCompressImages() {
  return canvasSupported();
}
