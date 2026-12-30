/** Request path of the full-quality variant of an avatar endpoint. */
export function fullAvatarPath(path: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}size=full`;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

/** A safe download name such as `Ada Lovelace.jpg`. */
export function avatarFileName(name: string, mime: string): string {
  const stem = name
    .replace(/[\\/:*?"<>|]|\p{C}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  const type = mime.split(";")[0]?.trim().toLowerCase() ?? "";
  const short = Array.from(stem).slice(0, 80).join("").trim();
  return `${short || "photo"}.${EXTENSIONS[type] ?? "jpg"}`;
}

export interface ViewerPhoto {
  blob: Blob;
  /** False when only the list-size photo could be loaded. */
  full: boolean;
}

/** Zoom bounds for the profile-photo lightbox. */
export const AVATAR_ZOOM_MIN = 1;
export const AVATAR_ZOOM_MAX = 4;
export const AVATAR_ZOOM_STEP = 0.5;

export function clampAvatarZoom(scale: number): number {
  if (!Number.isFinite(scale)) return AVATAR_ZOOM_MIN;
  return Math.min(AVATAR_ZOOM_MAX, Math.max(AVATAR_ZOOM_MIN, scale));
}

/** One zoom step from a button, keyboard or double tap, kept inside bounds. */
export function nextAvatarZoom(current: number, delta: number): number {
  const next = clampAvatarZoom(current) + (Number.isFinite(delta) ? delta : 0);
  return clampAvatarZoom(Math.round(next * 100) / 100);
}

/**
 * Keep a zoomed photo over its viewport: at scale 1 there is nowhere to pan,
 * and at scale s the photo may travel half its extra width/height each way.
 */
export function clampAvatarPan(
  pan: { x: number; y: number },
  scale: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const zoom = clampAvatarZoom(scale);
  if (zoom <= 1 || width <= 0 || height <= 0) return { x: 0, y: 0 };
  const maxX = ((zoom - 1) * width) / 2;
  const maxY = ((zoom - 1) * height) / 2;
  const clamp = (value: number, max: number) =>
    Math.min(max, Math.max(-max, Number.isFinite(value) ? value : 0));
  return { x: clamp(pan.x, maxX), y: clamp(pan.y, maxY) };
}

/**
 * The best photo available. A failed or empty full-size answer falls back to
 * the list photo, so Save never ends up without anything to save.
 */
export async function loadViewerPhoto(
  path: string,
  fetchPhoto: (path: string, signal?: AbortSignal) => Promise<ViewerPhoto>,
  signal?: AbortSignal,
): Promise<ViewerPhoto> {
  try {
    const photo = await fetchPhoto(fullAvatarPath(path), signal);
    if (photo.blob.size > 0) return photo;
  } catch (cause) {
    if (signal?.aborted) throw cause;
  }
  return { ...(await fetchPhoto(path, signal)), full: false };
}
