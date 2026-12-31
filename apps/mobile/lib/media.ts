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

import {
  galleryPermissionRequired,
  saveFileToGallery,
} from "./auto-save";
import { mediaErrorKeyFromBody } from "./drive-offload";
import { createShareMutex } from "./export-guard";
import { api } from "./api";
import { formatBytes, formatDuration } from "./format";
import { translateCurrent, type TranslationKey } from "./i18n/locales";
import type { Capabilities, ChatSource, UploadAsset } from "./types";

export function kindForMime(mime: string): MediaKind {
  const type = mime.toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}

/**
 * Map an image file extension to the MIME type the server should receive.
 * Known extensions the server stores are safe to keep on a download target;
 * missing or unknown ones fall back to one derived from the MIME type.
 */
const EXTENSION_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  avif: "image/avif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
  mkv: "video/x-matroska",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/aac",
  flac: "audio/flac",
  amr: "audio/amr",
  pdf: "application/pdf",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  doc: "application/msword",
  docx:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx:
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
  rtf: "application/rtf",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  vcf: "text/vcard",
  apk: "application/vnd.android.package-archive",
};

const MIME_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/heic-sequence": "heic",
  "image/heif-sequence": "heif",
  "image/bmp": "bmp",
  "image/x-ms-bmp": "bmp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/x-m4v": "m4v",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/3gpp": "3gp",
  "video/3gpp2": "3g2",
  "video/x-matroska": "mkv",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/m4a": "m4a",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/wave": "wav",
  "audio/aac": "aac",
  "audio/x-aac": "aac",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/amr": "amr",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/x-zip-compressed": "zip",
  "application/vnd.rar": "rar",
  "application/x-rar-compressed": "rar",
  "application/x-7z-compressed": "7z",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/rtf": "rtf",
  "application/rtf": "rtf",
  "application/json": "json",
  "application/xml": "xml",
  "text/xml": "xml",
  "text/html": "html",
  "text/vcard": "vcf",
  "text/x-vcard": "vcf",
  "application/vnd.android.package-archive": "apk",
};

/** Extension for a MIME type, or `bin` when nothing more specific is known. */
export function extensionForMime(mime: string | null | undefined): string {
  const normalized = (mime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!normalized) return "bin";
  const direct = MIME_EXTENSION[normalized];
  if (direct) return direct;
  if (normalized.startsWith("image/")) {
    if (normalized.includes("jpeg") || normalized.includes("jpg")) return "jpg";
    if (normalized.includes("png")) return "png";
    if (normalized.includes("webp")) return "webp";
    if (normalized.includes("gif")) return "gif";
    if (normalized.includes("heic")) return "heic";
    if (normalized.includes("heif")) return "heif";
    return "jpg";
  }
  if (normalized.startsWith("video/")) {
    if (normalized.includes("mp4")) return "mp4";
    if (normalized.includes("quicktime")) return "mov";
    if (normalized.includes("webm")) return "webm";
    if (normalized.includes("3gpp2")) return "3g2";
    if (normalized.includes("3gpp")) return "3gp";
    return "mp4";
  }
  if (normalized.startsWith("audio/")) {
    if (normalized.includes("ogg")) return "ogg";
    if (normalized.includes("opus")) return "opus";
    if (normalized.includes("m4a") || normalized.includes("mp4")) return "m4a";
    if (normalized.includes("mpeg") || normalized.includes("mp3")) return "mp3";
    if (normalized.includes("wav")) return "wav";
    if (normalized.includes("aac")) return "aac";
    return "mp3";
  }
  return "bin";
}

/**
 * Cache-file-safe media id: UUIDs stay untouched, while legacy/synthetic ids
 * (colons, spaces, path separators) become one clean single prefix. Using the
 * same sanitized id for both the prefix and the fallback filename prevents the
 * old `notification-media_<uuid>-notification-media_<uuid>.mp4` duplication.
 */
export function sanitizeMediaIdForCache(mediaId: string): string {
  const cleaned = (mediaId ?? "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(-80);
  return cleaned || "media";
}

/**
 * Seed media without a real server id (old push payloads, legacy synthetic
 * ids) is a display-only placeholder: never issue a `/media/<id>` request or
 * treat an empty local path as a real cache file.
 */
export function isPlaceholderMedia(
  media: Pick<MediaRef, "id"> | null | undefined,
): boolean {
  if (!media) return true;
  const id = typeof media.id === "string" ? media.id.trim() : "";
  return !id || id.startsWith("notification-media:");
}

const INTERNAL_MEDIA_ERROR_PATTERNS: readonly RegExp[] = [
  /Call to function/i,
  /ExponentFileSystem/i,
  /IOException/i,
  /java\.(?:io|lang)\./i,
  /ReactNativeJS/i,
  /ENOENT|EACCES|EPERM|EISDIR|ENOTDIR/i,
  /isn['’]t readable|not readable|No such file or directory/i,
  /\bLocation\s+['"`]/i,
  /\/(?:data|storage|sdcard|system|proc|var|private|tmp)\//i,
  /\bfile:\/\//i,
  /\b(?:TypeError|ReferenceError|SyntaxError|Network request failed|Failed to fetch)\b/i,
  /(?:^|\n)\s*at\s+[\w.$<>@/-]+(?:\([^)]*\)|:\d+:\d+)/m,
  /getInfoAsync|readAsStringAsync|deleteAsync|makeDirectoryAsync|copyAsync|createDownloadResumable/i,
  /rejected\.\s*→\s*Caused by/i,
];

function mediaFallbackKey(fallbackKind?: string | null): TranslationKey {
  switch ((fallbackKind ?? "").trim().toLowerCase()) {
    case "video":
      return "media.videoLoadFailed";
    case "audio":
    case "voice":
      return "media.voiceLoadFailed";
    case "open":
      return "media.openFailed";
    case "download":
      return "media.downloadFailed";
    case "photo":
      return "media.photoDownloadFailed";
    case "file":
      return "media.fileOpenFailed";
    default:
      return "media.loadFailed";
  }
}

/**
 * Turn any thrown value into copy a person can read. Our own localized errors
 * pass through; raw Expo/Java/JS errors, filesystem paths and stack traces are
 * replaced with a localized fallback so the UI never prints internals.
 */
export function mediaErrorMessage(
  cause: unknown,
  fallbackKind?: string | null,
): string {
  const raw =
    typeof cause === "string"
      ? cause
      : cause instanceof Error
        ? cause.message
        : "";
  const trimmed = raw.trim();
  if (
    trimmed &&
    !INTERNAL_MEDIA_ERROR_PATTERNS.some((pattern) => pattern.test(trimmed))
  ) {
    return trimmed;
  }
  return translateCurrent(mediaFallbackKey(fallbackKind));
}

/** Title/subtitle for a file card: never duplicate the kind label or show `0 B`. */
export function mediaFileCardCopy(
  media: Pick<MediaRef, "kind" | "file_name" | "size_bytes" | "duration_ms">,
  label: string,
): { title: string; subtitle: string } {
  const fileName =
    typeof media.file_name === "string" ? media.file_name.trim() : "";
  const title = fileName || label;
  const parts: string[] = [];
  if (title.toLowerCase() !== label.toLowerCase()) parts.push(label);
  if (Number.isFinite(media.size_bytes) && media.size_bytes > 0) {
    parts.push(formatBytes(media.size_bytes));
  }
  if (
    typeof media.duration_ms === "number" &&
    Number.isFinite(media.duration_ms) &&
    media.duration_ms > 0
  ) {
    parts.push(formatDuration(media.duration_ms));
  }
  return { title, subtitle: parts.join(" · ") };
}

/**
 * A cache/download file name with a real extension.
 *
 * WhatsApp media rows often arrive with `file_name: null`, and the bridge's
 * upload placeholder is literally `"file"`. Writing that into the cache gives
 * Android's MediaStore no MIME/extension to index (invisible in the gallery)
 * and hands the share sheet an extensionless file. Keep a trustworthy
 * file_name; otherwise derive `${id}.${extForMime(mime)}`.
 */
export function resolveDownloadFileName(media: {
  id: string;
  file_name?: string | null;
  mime_type?: string | null;
}): string {
  const mimeExt = extensionForMime(media.mime_type);
  const raw = typeof media.file_name === "string" ? media.file_name.trim() : "";
  // Only inspect the basename: a path-like name must not smuggle separators
  // into the cache filename before sanitization.
  const base = raw.split(/[\\/]/).pop()?.trim() ?? "";
  const lower = base.toLowerCase();
  if (base && lower !== "file" && lower !== "file.bin") {
    const dot = base.lastIndexOf(".");
    const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
    if (ext && Object.prototype.hasOwnProperty.call(EXTENSION_MIME, ext)) {
      return base;
    }
    // No extension or an unknown one (e.g. "file.unknown"): the MIME type is
    // the better source of truth, falling back to the id below.
  }
  return `${sanitizeMediaIdForCache(media.id)}.${mimeExt}`;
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
      name: asset.fileName ?? `photo-${Date.now()}.${extensionForMime(mime)}`,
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
    name: asset.fileName ?? `photo-${Date.now()}.${extensionForMime(mime)}`,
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
    if (galleryPermissionRequired()) {
      const permission = await MediaLibrary.requestPermissionsAsync(true);
      if (!permission.granted) return;
    }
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
    ...(prepared.waveform && prepared.waveform.length > 0
      ? { waveform: prepared.waveform }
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

/**
 * Why the server did not hand out a file, when it is something the person can
 * understand: the file is only on Google Drive and Google does not answer, a
 * restore has not brought it back yet, the archive is locked…
 */
function refusedMediaCopy(status: number, body: string): string | null {
  if (status === 410) return translateCurrent("err.viewOnceOpened");
  const key =
    mediaErrorKeyFromBody(body) ??
    (status === 423 ? "settings.backupDrive.offload.file.locked" : null);
  return key ? translateCurrent(key) : null;
}

/**
 * The reason a native `<Image>` failed. It only reports that it failed, so the
 * same file is asked for once more, one byte of it. Never with `open=1`: that
 * would spend a view-once view. Null when the server gives no known reason.
 */
export async function explainMediaFailure(
  mediaId: string,
  options: { thumbnail?: boolean; reveal?: boolean } = {},
): Promise<string | null> {
  try {
    const response = await fetch(
      api.mediaUri(mediaId, {
        thumbnail: options.thumbnail === true,
        reveal: options.reveal === true,
      }),
      { headers: { ...api.mediaHeaders(), Range: "bytes=0-0" } },
    );
    if (response.ok) return null;
    return refusedMediaCopy(
      response.status,
      await response.text().catch(() => ""),
    );
  } catch {
    return null;
  }
}

/**
 * Web cannot send headers from an <Image>; fetch an object URL instead.
 * XHR reports `progress` events with Content-Length so the bubble can paint a
 * real download bar; a fallback fetch keeps the old path if XHR is unavailable.
 */
export async function fetchMediaObjectUrl(
  mediaId: string,
  options: {
    thumbnail?: boolean;
    reveal?: boolean;
    open?: boolean;
    width?: number;
  } = {},
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const url = api.mediaUri(mediaId, options);
  const headers = api.mediaHeaders();
  const errorForStatus = (status: number, body = "") =>
    new Error(
      refusedMediaCopy(status, body) ?? translateCurrent("media.loadFailed"),
    );
  if (typeof XMLHttpRequest !== "undefined") {
    return new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url);
      xhr.responseType = "blob";
      for (const [name, value] of Object.entries(headers)) {
        try {
          xhr.setRequestHeader(name, value);
        } catch {
          // A forbidden header must not break the native-web fallback below.
        }
      }
      xhr.addEventListener("progress", (event) => {
        if (!event.lengthComputable || event.total <= 0) return;
        onProgress?.(Math.min(1, event.loaded / event.total));
      });
      xhr.addEventListener("load", () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          if (!xhr.response) {
            reject(errorForStatus(500));
            return;
          }
          onProgress?.(1);
          resolve(URL.createObjectURL(xhr.response as Blob));
          return;
        }
        const response = xhr.response;
        if (response instanceof Blob) {
          void response
            .text()
            .catch(() => "")
            .then((body) => reject(errorForStatus(xhr.status, body)));
          return;
        }
        reject(errorForStatus(xhr.status));
      });
      xhr.addEventListener("error", () => reject(errorForStatus(0)));
      xhr.addEventListener("abort", () =>
        reject(new Error(translateCurrent("media.downloadInterrupted"))),
      );
      xhr.send();
    });
  }
  const response = await fetch(url, { headers });
  if (!response.ok) {
    const reason = refusedMediaCopy(
      response.status,
      await response.text().catch(() => ""),
    );
    throw new Error(reason ?? translateCurrent("media.loadFailed"));
  }
  const blob = await response.blob();
  onProgress?.(1);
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
  const rawMediaId = typeof media.id === "string" ? media.id.trim() : "";
  if (
    rawMediaId.startsWith("local-media:") ||
    /^(?:file|content):\/\//i.test(rawMediaId)
  ) {
    throw new Error(translateCurrent("media.fileUnavailable"));
  }
  if (isPlaceholderMedia(media)) {
    throw new Error(translateCurrent("media.notificationPlaceholder"));
  }
  if (Platform.OS === "web") {
    options.onProgress?.(0);
    const uri = await fetchMediaObjectUrl(
      media.id,
      { reveal: options.reveal, open: options.open },
      (fraction) => options.onProgress?.(fraction),
    );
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
  const cacheId = sanitizeMediaIdForCache(rawMediaId);
  const resolvedName = resolveDownloadFileName({ ...media, id: cacheId });
  const safeName = resolvedName
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(-80);
  // When the fallback name is already `<cacheId>.<ext>`, do not repeat the
  // id in the shared cache path; keep the historical `<id>-<name>` shape for
  // real filenames like `clip.mp4`.
  const sharedName = safeName.startsWith(`${cacheId}.`)
    ? safeName
    : `${cacheId}-${safeName}`;
  const target = ephemeral
    ? `${directory}${cacheId}-${nextOneShotName()}-${safeName}`
    : `${directory}${sharedName}`;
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
        let cached = false;
        try {
          const info = await FileSystem.getInfoAsync(target);
          const emptyCachedFile =
            "size" in info &&
            typeof info.size === "number" &&
            info.size === 0;
          cached = Boolean(info.exists) && !emptyCachedFile;
          if (emptyCachedFile) {
            await FileSystem.deleteAsync(target, { idempotent: true }).catch(
              () => undefined,
            );
          }
        } catch {
          // A stale cache entry can make expo-file-system reject with a raw
          // Java/Expo IOException. Treat it as a miss, delete the bad path and
          // re-download from the server instead of surfacing the internals.
          cached = false;
          await FileSystem.deleteAsync(target, { idempotent: true }).catch(
            () => undefined,
          );
        }
        if (cached) {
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
        // The error body landed in the target file; it is deleted below.
        const body =
          result.status === 410
            ? ""
            : await FileSystem.readAsStringAsync(result.uri).catch(() => "");
        throw new Error(
          refusedMediaCopy(result.status, body) ??
            translateCurrent("media.downloadFailed"),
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
      const raw =
        typeof cause === "string"
          ? cause
          : cause instanceof Error
            ? cause.message
            : "";
      const friendly = mediaErrorMessage(cause, media.kind);
      if (friendly !== raw.trim()) throw new Error(friendly);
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
    let cached = false;
    try {
      const info = await FileSystem.getInfoAsync(target);
      const emptyCachedFile =
        "size" in info && typeof info.size === "number" && info.size === 0;
      cached = Boolean(info.exists) && !emptyCachedFile;
      if (emptyCachedFile) {
        await FileSystem.deleteAsync(target, { idempotent: true }).catch(
          () => undefined,
        );
      }
    } catch {
      cached = false;
      await FileSystem.deleteAsync(target, { idempotent: true }).catch(
        () => undefined,
      );
    }
    if (cached) {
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

  let result: Awaited<ReturnType<typeof resumable.downloadAsync>>;
  try {
    result = await resumable.downloadAsync();
  } catch (cause) {
    throw new Error(mediaErrorMessage(cause, "photo"));
  }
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

/** One system share sheet at a time; a second call waits instead of throwing. */
const shareMutex = createShareMutex();

/**
 * Android's `Linking.openURL(file://…)` cannot hand a private cache file to
 * another app (FileUriExposedException). Turn it into a `content://` URI and a
 * `VIEW` intent the system can grant read access to. Returns false when no app
 * accepted it or the native module is unavailable.
 */
async function openWithAndroidViewIntent(
  uri: string,
  mimeType?: string,
): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  try {
    const contentUri = await FileSystem.getContentUriAsync(uri);
    // Lazy, so a build that predates the native module still falls back.
    const IntentLauncher = await import("expo-intent-launcher");
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
      data: contentUri,
      ...(mimeType ? { type: mimeType } : {}),
      // FLAG_GRANT_READ_URI_PERMISSION: the viewer reads our cached copy.
      flags: 1,
    });
    return true;
  } catch {
    return false;
  }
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
  if (Platform.OS !== "web") {
    let available = false;
    try {
      available = await Sharing.isAvailableAsync();
    } catch {
      available = false;
    }
    if (available) {
      const payload = {
        dialogTitle: options.dialogTitle,
        ...(options.mimeType ? { mimeType: options.mimeType } : {}),
      };
      await shareMutex.run(() => Sharing.shareAsync(uri, payload));
      return "shared";
    }
  }
  if (Platform.OS === "android") {
    // A private cache file cannot be opened through a file:// URL on Android.
    if (await openWithAndroidViewIntent(uri, options.mimeType)) {
      return "opened";
    }
    throw new Error(translateCurrent("media.openFailed"));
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
    if (await openWithAndroidViewIntent(uri, options.mimeType)) {
      return "player";
    }
    // No app accepted the intent; the share sheet can still hand it over.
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
  options: {
    dialogTitle: string;
    mimeType?: string;
    /** Dedupe key shared with auto-save (message id / media id). */
    key?: string | null;
  },
): Promise<SaveOutcome> {
  if (Platform.OS !== "web") {
    // An explicit Save tap retries a previously denied permission prompt
    // instead of silently reusing a memoized background denial.
    const outcome = await saveFileToGallery(uri, {
      key: options.key ?? null,
      retryDenied: true,
    });
    if (outcome === "saved") return "gallery";
    if (outcome === "denied") return "denied";
  }
  const outcome = await shareFile(uri, options);
  return outcome === "shared" ? "sheet" : "opened";
}
