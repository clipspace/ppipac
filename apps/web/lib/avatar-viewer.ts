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
