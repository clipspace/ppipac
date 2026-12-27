/**
 * Media helpers. Thumbnails and full images authenticate with an
 * Authorization header (expo-image supports headers on native). Anything that
 * cannot stream through expo-image is downloaded to the cache on demand.
 */

import { Image as RNImage, Linking, Platform } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import type { MediaKind, MediaRef } from "@ppipac/contracts";

import { saveFileToGallery } from "./auto-save";
import { api } from "./api";
import { translateCurrent } from "./i18n/locales";
import type { Capabilities, ChatSource, UploadAsset } from "./types";

export function kindForMime(mime: string): MediaKind {
  const type = mime.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}

function extensionFor(mime: string): string {
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("mp4")) return "mp4";
  if (mime.includes("mp3")) return "mp3";
  if (mime.includes("pdf")) return "pdf";
  return "bin";
}

/**
 * Open the system picker for one or more photos. `quality: 1` uses the raw
 * exporter, so a photo is not recompressed on the way in. Android's picker
 * hands back a still for a motion photo (Live Photos are iOS-only), which is
 * exactly what WhatsApp sends from an Android phone.
 */
export async function pickImages(limit = 10): Promise<UploadAsset[]> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error(translateCurrent("media.photoAccessOff"));
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "livePhotos"],
    quality: 1,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    orderedSelection: true,
    exif: false,
  });
  if (result.canceled) return [];
  return result.assets.map((asset) => {
    const mime = asset.mimeType ?? "image/jpeg";
    return {
      uri: asset.uri,
      name: asset.fileName ?? `photo-${Date.now()}.${extensionFor(mime)}`,
      type: mime,
      ...(asset.fileSize ? { size: asset.fileSize } : {}),
      ...(asset.file ? { file: asset.file } : {}),
    };
  });
}

/** Take one photo with the system camera. */
export async function pickCameraImage(): Promise<UploadAsset | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new Error(translateCurrent("media.cameraAccessOff"));
  }
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    quality: 1,
    exif: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  // Keep a copy in the phone's gallery by default, the same way the system
  // camera app would. A denied permission must not block attaching the shot.
  await archiveCapturedMedia(asset.uri);
  const mime = asset.mimeType ?? "image/jpeg";
  return {
    uri: asset.uri,
    name: asset.fileName ?? `photo-${Date.now()}.${extensionFor(mime)}`,
    type: mime,
    ...(asset.fileSize ? { size: asset.fileSize } : {}),
    ...(typeof asset.width === "number" && asset.width > 0
      ? { width: asset.width }
      : {}),
    ...(typeof asset.height === "number" && asset.height > 0
      ? { height: asset.height }
      : {}),
    ...(asset.file ? { file: asset.file } : {}),
  };
}

/**
 * Best-effort gallery copy for a camera capture (photo or video): the media
 * still attaches when the user has not allowed gallery writes. Downloads that
 * the user explicitly saves use `savePhotoFile`, which reports a denied
 * permission honestly.
 */
export async function archiveCapturedMedia(uri: string): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    const MediaLibrary = await import("expo-media-library");
    const permission = await MediaLibrary.requestPermissionsAsync(true);
    if (!permission.granted) return;
    await MediaLibrary.Asset.create(uri);
  } catch {
    // The capture is already in cache and will still upload.
  }
}

export async function pickDocument(): Promise<UploadAsset | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "*/*",
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  return {
    uri: asset.uri,
    name: asset.name,
    type: asset.mimeType ?? "application/octet-stream",
    ...(asset.size ? { size: asset.size } : {}),
    ...(asset.file ? { file: asset.file } : {}),
  };
}

/** Pick an audio file to send as a regular audio attachment. */
export async function pickAudio(): Promise<UploadAsset | null> {
  const result = await DocumentPicker.getDocumentAsync({
    type: "audio/*",
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  return {
    uri: asset.uri,
    name: asset.name,
    type: asset.mimeType ?? "audio/mpeg",
    ...(asset.size ? { size: asset.size } : {}),
  };
}

export async function uploadAsset(
  asset: UploadAsset,
  options: {
    viewOnce?: boolean;
    voiceNote?: boolean;
    kind?: MediaKind;
    /** Convert non-JPEG images to JPEG for a source that requires JPEG bytes. */
    convertImagesToJpeg?: boolean;
    onProgress?: (percent: number) => void;
  } = {},
): Promise<MediaRef> {
  const prepared = await prepareUploadAsset(asset, options.kind, {
    convertImagesToJpeg: options.convertImagesToJpeg === true,
  });
  return api.uploadMedia(prepared, {
    kind: options.kind ?? kindForMime(prepared.type),
    ...(options.viewOnce ? { viewOnce: true } : {}),
    ...(options.voiceNote ? { voiceNote: true } : {}),
    ...(prepared.width !== undefined ? { width: prepared.width } : {}),
    ...(prepared.height !== undefined ? { height: prepared.height } : {}),
    ...(prepared.durationMs !== undefined
      ? { durationMs: prepared.durationMs }
      : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
  });
}

/**
 * Whether this chat's upload target needs JPEG image bytes.
 *
 * Only Instagram's private user-session API rejects non-JPEG photos (it checks
 * both MIME and JPEG magic bytes in the bridge). Graph Instagram, Facebook,
 * WhatsApp and the other bridges accept PNG/GIF/WebP as-is; converting them
 * would drop GIF animation and PNG alpha for no benefit. The user-session path
 * is the one whose capabilities advertise `media_captions: false`.
 */
export function requiresJpegImageUpload(
  source: ChatSource | null | undefined,
  capabilities: Pick<Capabilities, "media_captions"> | null | undefined,
): boolean {
  return source === "instagram" && capabilities?.media_captions === false;
}

/** Largest edge kept when converting a photo for upload; preserves detail. */
export const MAX_UPLOAD_IMAGE_DIMENSION = 4096;
/** High-quality JPEG output; Instagram requires JPEG bytes for photos. */
export const JPEG_UPLOAD_QUALITY = 0.9;

/** Keep a file's stem and give it the `.jpg` extension. */
export function jpegFileName(name: string): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "photo.jpg";
  const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  const base = trimmed.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return `${stem || "photo"}.jpg`;
}

function imageSize(uri: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const getter = (
      RNImage as unknown as {
        getSize?: (
          target: string,
          success: (width: number, height: number) => void,
          failure?: () => void,
        ) => void;
      }
    )?.getSize;
    if (typeof getter !== "function") {
      resolve(null);
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (size: { width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(size);
    };
    timer = setTimeout(() => finish(null), 1_500);
    try {
      getter(
        uri,
        (width, height) => {
          finish(
            Number.isFinite(width) &&
              Number.isFinite(height) &&
              width > 0 &&
              height > 0
              ? { width, height }
              : null,
          );
        },
        () => finish(null),
      );
    } catch {
      finish(null);
    }
  });
}

/**
 * Instagram's private media API only accepts JPEG photos (with JPEG magic
 * bytes), and the server stores the MIME the client uploads. Only callers
 * whose target requires JPEG pass `convertImagesToJpeg` (see
 * `requiresJpegImageUpload`); everything else keeps the original bytes so
 * GIF animation and PNG alpha survive. Web never converts here because the
 * browser upload path carries a `File` handle the native converter cannot
 * rewrite. Videos are not transcoded here (no transcoder in the app); a
 * non-MP4 clip reaches the bridge's honest `send_error` instead.
 */
export async function prepareUploadAsset(
  asset: UploadAsset,
  kind?: MediaKind,
  options: { convertImagesToJpeg?: boolean } = {},
): Promise<UploadAsset> {
  const type = (asset.type ?? "").trim().toLowerCase();
  const resolvedKind = kind ?? kindForMime(type);
  if (resolvedKind !== "image") return asset;
  if (type === "image/jpg") {
    return {
      ...asset,
      name: jpegFileName(asset.name),
      type: "image/jpeg",
    };
  }
  if (type === "image/jpeg") return asset;
  if (!options.convertImagesToJpeg || Platform.OS === "web") return asset;
  let converted: { uri: string; width?: number; height?: number };
  try {
    // Loaded lazily: non-image uploads and tests that never convert a photo
    // do not pull the native module (or its Expo dev setup) into memory.
    const { manipulateAsync, SaveFormat } = await import(
      "expo-image-manipulator"
    );
    const size = await imageSize(asset.uri);
    const actions: Array<{ resize: { width?: number; height?: number } }> = [];
    if (size && Math.max(size.width, size.height) > MAX_UPLOAD_IMAGE_DIMENSION) {
      if (size.width >= size.height) {
        actions.push({ resize: { width: MAX_UPLOAD_IMAGE_DIMENSION } });
      } else {
        actions.push({ resize: { height: MAX_UPLOAD_IMAGE_DIMENSION } });
      }
    }
    converted = await manipulateAsync(asset.uri, actions, {
      compress: JPEG_UPLOAD_QUALITY,
      format: SaveFormat.JPEG,
    });
  } catch {
    throw new Error(translateCurrent("media.imageConvertFailed"));
  }
  if (!converted?.uri) {
    throw new Error(translateCurrent("media.imageConvertFailed"));
  }
  // The converted bytes live at the new URI: drop the original Web `File`
  // handle and stale size so `uploadMedia` sends the JPEG, not the source.
  const { file: _file, size: _size, ...rest } = asset;
  return {
    ...rest,
    uri: converted.uri,
    ...(typeof converted.width === "number" && converted.width > 0
      ? { width: converted.width }
      : {}),
    ...(typeof converted.height === "number" && converted.height > 0
      ? { height: converted.height }
      : {}),
    name: jpegFileName(asset.name),
    type: "image/jpeg",
  };
}

export function imageSource(
  mediaId: string,
  options: {
    thumbnail?: boolean;
    reveal?: boolean;
    open?: boolean;
    width?: number;
  } = {},
): { uri: string; headers: Record<string, string> } {
  return {
    uri: api.mediaUri(mediaId, options),
    headers: api.mediaHeaders(),
  };
}

/** Web cannot send headers from an <Image>; fetch an object URL instead. */
export async function fetchMediaObjectUrl(
  mediaId: string,
  options: {
    thumbnail?: boolean;
    reveal?: boolean;
    open?: boolean;
    width?: number;
  } = {},
): Promise<string> {
  const response = await fetch(api.mediaUri(mediaId, options), {
    headers: api.mediaHeaders(),
  });
  if (!response.ok) {
    throw new Error(
      response.status === 410
        ? translateCurrent("err.viewOnceOpened")
        : translateCurrent("media.loadFailed"),
    );
  }
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

interface PendingMediaDownload {
  promise: Promise<string>;
  listeners: Set<(fraction: number) => void>;
  progress: number;
}

/**
 * Downloads already landing in the cache, keyed by target + auth options. A
 * viewer that swipes away mid-download and straight back joins the same task
 * instead of writing the same cache file twice.
 */
const pendingMediaDownloads = new Map<string, PendingMediaDownload>();

/**
 * Cache targets whose cleanup failed after an interrupted/rejected download.
 * A later attempt must delete them before trusting `getInfoAsync().exists`.
 */
const taintedMediaTargets = new Set<string>();

/** Dedicated cache folders so logout can wipe everything media-related. */
const MEDIA_CACHE_DIR = "ppipac-media/";
const ONE_SHOT_CACHE_DIR = "ppipac-once/";

/** Active native downloads, so a logout purge can cancel them too. */
const activeMediaDownloads = new Set<FileSystem.DownloadResumable>();

/**
 * Bumped by `purgeMediaCache`. A download that started before the purge must
 * never leave its bytes behind after finishing.
 */
let mediaCacheEpoch = 0;
let oneShotSeq = 0;

function cacheDirectoryFor(kind: "media" | "once"): string | null {
  const root = FileSystem.cacheDirectory;
  if (!root) return null;
  return `${root}${kind === "once" ? ONE_SHOT_CACHE_DIR : MEDIA_CACHE_DIR}`;
}

async function ensureCacheDirectory(directory: string): Promise<void> {
  try {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  } catch {
    // Already exists (or the platform refused); the download reports a real
    // filesystem failure itself if the folder is still missing.
  }
}

function nextOneShotName(): string {
  oneShotSeq += 1;
  return `${Date.now().toString(36)}-${oneShotSeq}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/** Remove a one-shot (open=1) download once its viewer or share is done. */
export async function discardMediaDownload(uri: string): Promise<void> {
  if (!uri) return;
  if (Platform.OS === "web") {
    if (uri.startsWith("blob:")) URL.revokeObjectURL(uri);
    return;
  }
  const onceDir = cacheDirectoryFor("once");
  if (!onceDir || !uri.startsWith(onceDir)) return;
  taintedMediaTargets.delete(uri);
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // Best effort: the file is ephemeral and logout purges the whole folder.
  }
}

/**
 * Drop every cached media file: shared thumbnails/files/photos and any
 * one-shot view-once temp files. Called on logout/account switch so bytes from
 * one account never survive into the next session.
 */
export async function purgeMediaCache(): Promise<void> {
  mediaCacheEpoch += 1;
  taintedMediaTargets.clear();
  for (const handle of activeMediaDownloads) {
    try {
      void handle.cancelAsync?.().catch(() => undefined);
    } catch {
      // A download that already finished has nothing to cancel.
    }
  }
  activeMediaDownloads.clear();
  if (Platform.OS !== "web") {
    const root = FileSystem.cacheDirectory;
    if (root) {
      for (const dir of [
        `${root}${MEDIA_CACHE_DIR}`,
        `${root}${ONE_SHOT_CACHE_DIR}`,
        `${root}ppipac-feed/`,
      ]) {
        try {
          await FileSystem.deleteAsync(dir, { idempotent: true });
        } catch {
          // A cache folder that cannot be removed must not block sign-out.
        }
      }
    }
  }
  for (const hook of [...mediaPurgeHooks]) {
    try {
      await hook();
    } catch {
      // An extra cache folder that fails to purge must not block sign-out.
    }
  }
}

const mediaPurgeHooks = new Set<() => Promise<void> | void>();

/** Register extra cache cleanup (e.g. feed media files) for logout purges. */
export function registerMediaPurgeHook(
  hook: () => Promise<void> | void,
): () => void {
  mediaPurgeHooks.add(hook);
  return () => {
    mediaPurgeHooks.delete(hook);
  };
}

async function joinPendingDownload(
  entry: PendingMediaDownload,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  if (!onProgress) return entry.promise;
  onProgress(entry.progress);
  entry.listeners.add(onProgress);
  try {
    return await entry.promise;
  } finally {
    entry.listeners.delete(onProgress);
  }
}

/**
 * Download to the cache directory so another app can open it. Used for
 * documents, audio and video, where an inline player is not guaranteed.
 */
export async function downloadMedia(
  media: MediaRef,
  options: {
    reveal?: boolean;
    /** `true` spends a view-once message's single view; only the commit sends it. */
    open?: boolean;
    /** Called with 0..1 while bytes land, so the card can show real progress. */
    onProgress?: (fraction: number) => void;
  } = {},
): Promise<string> {
  if (Platform.OS === "web") {
    options.onProgress?.(0);
    const uri = await fetchMediaObjectUrl(media.id, options);
    options.onProgress?.(1);
    return uri;
  }
  // View-once bytes never enter the shared cache. `open=1` writes a unique
  // one-shot temp file the caller deletes; a non-reveal request for a
  // view-once item is treated the same way as defense in depth.
  const ephemeral =
    options.open === true || (Boolean(media.view_once) && !options.reveal);
  const directory = cacheDirectoryFor(ephemeral ? "once" : "media");
  if (!directory) throw new Error(translateCurrent("media.noCacheDir"));
  await ensureCacheDirectory(directory);
  const safeName = (media.file_name ?? `${media.id}.${extensionFor(media.mime_type)}`)
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(-80);
  const target = ephemeral
    ? `${directory}${media.id}-${nextOneShotName()}-${safeName}`
    : `${directory}${media.id}-${safeName}`;
  const epoch = mediaCacheEpoch;
  const key = `${target}|${options.open ? "open" : ""}|${options.reveal ? "reveal" : ""}`;
  const existing = pendingMediaDownloads.get(key);
  if (existing) return joinPendingDownload(existing, options.onProgress);

  const entry: PendingMediaDownload = {
    promise: Promise.resolve(target),
    listeners: new Set(options.onProgress ? [options.onProgress] : []),
    progress: 0,
  };
  const emitProgress = (fraction: number) => {
    entry.progress = fraction;
    for (const listener of entry.listeners) listener(fraction);
  };
  const discardPartial = async () => {
    try {
      await FileSystem.deleteAsync(target, { idempotent: true });
      taintedMediaTargets.delete(target);
    } catch {
      // Remember the target so a later attempt deletes it instead of
      // returning the partial file as a cache hit.
      taintedMediaTargets.add(target);
    }
  };
  const task = (async () => {
    let writing = false;
    try {
      if (taintedMediaTargets.has(target)) {
        await FileSystem.deleteAsync(target, { idempotent: true });
        taintedMediaTargets.delete(target);
      }
      if (!ephemeral) {
        const info = await FileSystem.getInfoAsync(target);
        if (info.exists) {
          if (epoch !== mediaCacheEpoch) {
            throw new Error(translateCurrent("media.cacheCleared"));
          }
          emitProgress(1);
          return target;
        }
      }
      writing = true;
      const resumable = FileSystem.createDownloadResumable(
        api.mediaUri(media.id, options),
        target,
        { headers: api.mediaHeaders() },
        (progress) => {
          if (progress.totalBytesExpectedToWrite > 0) {
            emitProgress(
              Math.min(
                1,
                progress.totalBytesWritten / progress.totalBytesExpectedToWrite,
              ),
            );
          }
        },
      );
      activeMediaDownloads.add(resumable);
      let result: Awaited<ReturnType<typeof resumable.downloadAsync>>;
      try {
        result = await resumable.downloadAsync();
      } finally {
        activeMediaDownloads.delete(resumable);
      }
      if (!result) {
        throw new Error(translateCurrent("media.downloadInterrupted"));
      }
      if (result.status !== 200) {
        throw new Error(
          result.status === 410
            ? translateCurrent("err.viewOnceOpened")
            : translateCurrent("media.downloadFailed"),
        );
      }
      if (epoch !== mediaCacheEpoch) {
        throw new Error(translateCurrent("media.cacheCleared"));
      }
      emitProgress(1);
      taintedMediaTargets.delete(target);
      return result.uri;
    } catch (cause) {
      // A failed/interrupted download can leave a partial file (or an HTTP
      // error body) at the final target path; never let the cache treat it as
      // a complete clip on the next open.
      if (writing) await discardPartial();
      throw cause;
    }
  })();
  entry.promise = task.finally(() => {
    if (pendingMediaDownloads.get(key) === entry) {
      pendingMediaDownloads.delete(key);
    }
  });
  pendingMediaDownloads.set(key, entry);
  try {
    return await entry.promise;
  } finally {
    if (options.onProgress) entry.listeners.delete(options.onProgress);
  }
}

/**
 * Download an authenticated URL to the cache so another app can open it.
 *
 * `downloadMedia` does the same for bytes the server addresses by media id;
 * a profile photo is addressed by chat (or sender) and sits behind the same
 * bearer token, so the URL is the only thing that differs. A resized profile
 * photo is small enough that the app's own photo route is the only endpoint
 * needed — there is no separate "original" to ask for.
 */
export async function downloadAuthenticatedFile(
  url: string,
  fileName: string,
  options: {
    headers?: Record<string, string>;
    /** Called with 0..1 while bytes land. */
    onProgress?: (fraction: number) => void;
    /** Re-download even if a cached copy exists (a photo can change). */
    refresh?: boolean;
  } = {},
): Promise<string> {
  if (Platform.OS === "web") {
    options.onProgress?.(0);
    const response = await fetch(url, { headers: options.headers });
    if (!response.ok) {
      throw new Error(
        response.status === 404
          ? translateCurrent("media.photoNotAvailable")
          : translateCurrent("media.photoDownloadFailed"),
      );
    }
    const blob = await response.blob();
    options.onProgress?.(1);
    return URL.createObjectURL(blob);
  }

  const directory = cacheDirectoryFor("media");
  if (!directory) throw new Error(translateCurrent("media.noCacheDir"));
  await ensureCacheDirectory(directory);
  const safeName = fileName
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(-80);
  const target = `${directory}${safeName}`;
  if (options.refresh) {
    await FileSystem.deleteAsync(target, { idempotent: true });
  } else {
    const info = await FileSystem.getInfoAsync(target);
    if (info.exists) {
      options.onProgress?.(1);
      return target;
    }
  }

  const resumable = FileSystem.createDownloadResumable(
    url,
    target,
    { headers: options.headers ?? {} },
    (progress) => {
      if (progress.totalBytesExpectedToWrite > 0) {
        options.onProgress?.(
          Math.min(
            1,
            progress.totalBytesWritten / progress.totalBytesExpectedToWrite,
          ),
        );
      }
    },
  );

  const result = await resumable.downloadAsync();
  if (!result) throw new Error(translateCurrent("media.downloadInterrupted"));
  if (result.status !== 200) {
    throw new Error(
      result.status === 404
        ? translateCurrent("media.photoNotAvailable")
        : translateCurrent("media.photoDownloadFailed"),
    );
  }
  options.onProgress?.(1);
  return result.uri;
}

/**
 * Hand a local file to the platform: the system share sheet on a device, a new
 * browser tab on the web (there is no share sheet there).
 *
 * The share sheet is also a real save path — iOS offers "Save Image", Android
 * offers "Save to Files" / Drive — and the user's own picker decides where the
 * copy lands. Callers must not claim a save happened when this resolves: it
 * only means the sheet was shown.
 */
export async function shareFile(
  uri: string,
  options: { dialogTitle: string; mimeType?: string },
): Promise<"shared" | "opened"> {
  if (Platform.OS !== "web" && (await Sharing.isAvailableAsync())) {
    await Sharing.shareAsync(uri, {
      dialogTitle: options.dialogTitle,
      ...(options.mimeType ? { mimeType: options.mimeType } : {}),
    });
    return "shared";
  }
  await Linking.openURL(uri);
  return "opened";
}

export type PlaybackTarget = "player" | "browser" | "sheet";

/**
 * Hand a downloaded clip to something that actually plays it.
 *
 * ppipac has no in-app video surface: `expo-video` is not a dependency, and the
 * media route needs a bearer token the system player cannot send — so the file
 * is downloaded first and the cached copy is opened by the platform:
 *
 * - Android gets a `VIEW` intent on a `content://` URI, which is the phone's
 *   video player (seek bar, fullscreen, sound) and works on the same file the
 *   app would otherwise have shared.
 * - The web gets a new tab; the browser plays the blob natively.
 * - iOS has no player without a video dependency, so it keeps the share sheet;
 *   the caller must not promise playback there and says so instead.
 *
 * A poster is never a promise of playback on its own: every path here either
 * starts a real player or reports the sheet fallback.
 */
export async function playMediaFile(
  uri: string,
  options: { mimeType?: string; dialogTitle?: string } = {},
): Promise<PlaybackTarget> {
  if (Platform.OS === "android") {
    try {
      const contentUri = await FileSystem.getContentUriAsync(uri);
      // Lazy, so a build that predates the native module still falls back to
      // the share sheet instead of failing at import time.
      const IntentLauncher = await import("expo-intent-launcher");
      await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
        data: contentUri,
        ...(options.mimeType ? { type: options.mimeType } : {}),
        // FLAG_GRANT_READ_URI_PERMISSION: the player reads our cached copy.
        flags: 1,
      });
      return "player";
    } catch {
      // No app accepted the intent; the share sheet can still hand it over.
    }
  }
  const outcome = await shareFile(uri, {
    dialogTitle: options.dialogTitle ?? "Open video",
    ...(options.mimeType ? { mimeType: options.mimeType } : {}),
  });
  return outcome === "shared" ? "sheet" : "browser";
}

export type SaveOutcome = "gallery" | "sheet" | "opened" | "denied";

/**
 * Save a downloaded photo where the user will find it again.
 *
 * On a phone the destination is the gallery on both platforms through the
 * shared `expo-media-library` permission helper (requested once, denial
 * remembered until the setting/retry signal resets it). A build that predates
 * the native module falls back to the share sheet instead of failing at
 * startup. The request is write-only: exporting a photo never asks ppipac to
 * read the camera roll.
 *
 * The web has no gallery write; it keeps the browser/share path.
 *
 * Only `"gallery"` means the photo is in the gallery. `"sheet"` means the sheet
 * was shown and the user chose a destination (or dismissed it); `"opened"`
 * means the browser opened the file; `"denied"` means gallery permission was
 * refused. Callers must not report a save for any non-gallery outcome.
 */
export async function savePhotoFile(
  uri: string,
  options: { dialogTitle: string; mimeType?: string },
): Promise<SaveOutcome> {
  if (Platform.OS !== "web") {
    const outcome = await saveFileToGallery(uri);
    if (outcome === "saved") return "gallery";
    if (outcome === "denied") return "denied";
  }
  const outcome = await shareFile(uri, options);
  return outcome === "shared" ? "sheet" : "opened";
}
