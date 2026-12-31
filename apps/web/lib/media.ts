import type { MediaKind, MediaRef } from "@ppipac/contracts";

import { formatBytes, formatDuration } from "@/lib/format";

/* -------------------------------------------------------------------------- */
/* Kind / MIME classification                                                 */
/* -------------------------------------------------------------------------- */

/** Classify a MIME type the same way mobile `kindForMime` does. */
export function kindForMime(mime: string | null | undefined): MediaKind {
  const type = (mime ?? "").toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}

export function mediaKindForFile(file: File): MediaKind {
  return kindForMime(file.type);
}

/**
 * Known file extensions the server stores, mapped to the MIME type it should
 * receive. Kept identical to `apps/mobile/lib/media.ts`.
 */
export const EXTENSION_MIME: Record<string, string> = {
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
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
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

/* -------------------------------------------------------------------------- */
/* Media ids, placeholders and file names                                     */
/* -------------------------------------------------------------------------- */

/**
 * Cache/download-safe media id: UUIDs stay untouched while legacy/synthetic
 * ids (colons, spaces, path separators) become one clean prefix.
 */
export function sanitizeMediaIdForCache(mediaId: string): string {
  const cleaned = (mediaId ?? "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(-80);
  return cleaned || "media";
}

/**
 * Media without a real server id (old push payloads / notification seeds) is a
 * display-only placeholder: never request `/media/<id>` or treat it as a file.
 */
export function isPlaceholderMedia(
  media: Pick<MediaRef, "id"> | null | undefined,
): boolean {
  if (!media) return true;
  const id = typeof media.id === "string" ? media.id.trim() : "";
  return !id || id.startsWith("notification-media:");
}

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

/**
 * A download file name with a real extension. WhatsApp rows often carry
 * `file_name: null` and the bridge placeholder is literally `"file"`, which
 * leaves the browser download without a usable extension. Keep a trustworthy
 * file name; otherwise derive `${id}.${extForMime(mime)}`.
 */
export function resolveDownloadFileName(media: {
  id: string;
  file_name?: string | null;
  mime_type?: string | null;
}): string {
  const mimeExt = extensionForMime(media.mime_type);
  const raw = typeof media.file_name === "string" ? media.file_name.trim() : "";
  // Only inspect the basename: a path-like name must not smuggle separators.
  const base = raw.split(/[\\/]/).pop()?.trim() ?? "";
  const lower = base.toLowerCase();
  if (base && lower !== "file" && lower !== "file.bin") {
    const dot = base.lastIndexOf(".");
    const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
    if (ext && Object.prototype.hasOwnProperty.call(EXTENSION_MIME, ext)) {
      return base;
    }
  }
  return `${sanitizeMediaIdForCache(media.id)}.${mimeExt}`;
}

/* -------------------------------------------------------------------------- */
/* Size formatting and file card copy                                         */
/* -------------------------------------------------------------------------- */

/** Human size with the 0 B placeholder hidden, as on mobile. */
export function formatMediaSize(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return "";
  }
  return formatBytes(bytes);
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
  const size = formatMediaSize(media.size_bytes);
  if (size) parts.push(size);
  if (
    typeof media.duration_ms === "number" &&
    Number.isFinite(media.duration_ms) &&
    media.duration_ms > 0
  ) {
    parts.push(formatDuration(media.duration_ms));
  }
  return { title, subtitle: parts.join(" · ") };
}

/* -------------------------------------------------------------------------- */
/* Thumbnail / preview policy                                                 */
/* -------------------------------------------------------------------------- */

export type MediaPreview = "blurred" | "normal" | "consumed" | "placeholder";

/**
 * The server only derives thumbnails for photos and video posters, so a
 * sticker always reports `thumbnail_available: false`; its own webp is the
 * preview. View-once stays strict: only a real thumbnail may qualify.
 */
export function previewThumbnailAvailable(
  media: { kind: string; thumbnail_available: boolean },
  viewOnce: boolean,
): boolean {
  if (media.thumbnail_available) return true;
  return media.kind === "sticker" && !viewOnce;
}

export interface MediaPreviewInput {
  viewOnce: boolean;
  viewed: boolean;
  opened: boolean;
  revealed: boolean;
  keepViewOnce: boolean;
  thumbnailAvailable: boolean;
}

/**
 * What the media bubble should draw. Mirrors `apps/mobile/lib/media-preview.ts`:
 * unopened view-once media never fetches a preview before the tap spends it.
 */
export function mediaPreview(input: MediaPreviewInput): MediaPreview {
  if (!input.viewOnce) {
    return input.thumbnailAvailable ? "normal" : "placeholder";
  }
  if (input.revealed) {
    return input.thumbnailAvailable ? "normal" : "placeholder";
  }
  if (!input.viewed && !input.opened) {
    return "placeholder";
  }
  if (input.keepViewOnce) {
    return input.thumbnailAvailable ? "normal" : "placeholder";
  }
  return "consumed";
}

export function shouldBlurPreview(input: MediaPreviewInput): boolean {
  return mediaPreview(input) === "blurred";
}

export interface MediaViewOnceStateInput extends MediaPreviewInput {
  /** A deleted row whose archived media is still present in the payload. */
  archivedCopy?: boolean;
}

export interface MediaViewOnceState {
  preview: MediaPreview;
  /** The one view is spent and no archived copy is kept. */
  consumed: boolean;
  /** Unopened view-once: nothing may be fetched until the deliberate tap. */
  waitingToOpen: boolean;
  /** Requests must carry `reveal=1` for this state. */
  revealArchived: boolean;
  /** Safe to auto-load/render bytes in the bubble. */
  canAutoLoad: boolean;
  /** Safe to register in the swipe/zoom viewer queue. */
  canEnterViewer: boolean;
  /** Save/share allowed for this state. */
  exportable: boolean;
}

/**
 * One pure decision table for the web media bubble and viewer queue. Mirrors
 * mobile `media-preview` + `media-actions` so kept opened view-once auto-loads,
 * consumed view-once never renders/zooms, and unopened view-once exposes no
 * preview or export.
 */
export function mediaViewOnceState(
  input: MediaViewOnceStateInput,
): MediaViewOnceState {
  const archivedRevealed = input.revealed || Boolean(input.archivedCopy);
  const preview = mediaPreview({ ...input, revealed: archivedRevealed });
  const consumed = preview === "consumed";
  const waitingToOpen = Boolean(
    input.viewOnce &&
      !input.viewed &&
      !input.opened &&
      !archivedRevealed,
  );
  const revealArchived = needsReveal({
    viewOnce: input.viewOnce,
    viewed: input.viewed,
    opened: input.opened,
    revealed: archivedRevealed,
    keepViewOnce: input.keepViewOnce,
  });
  const exportable = input.viewOnce
    ? archivedRevealed || ((input.viewed || input.opened) && input.keepViewOnce)
    : true;
  return {
    preview,
    consumed,
    waitingToOpen,
    revealArchived,
    canAutoLoad: !waitingToOpen && !consumed,
    canEnterViewer: !waitingToOpen && !consumed,
    exportable,
  };
}

/**
 * True when a request for the media has to carry `reveal=1`: the archived copy
 * is reachable because the owner keeps opened view-once media, or because they
 * already revealed it.
 */
export function needsReveal(input: {
  viewOnce: boolean;
  viewed: boolean;
  opened: boolean;
  revealed: boolean;
  keepViewOnce: boolean;
}): boolean {
  if (input.revealed) return true;
  return input.viewOnce && input.keepViewOnce && input.viewed;
}

/* -------------------------------------------------------------------------- */
/* Friendly error mapping                                                     */
/* -------------------------------------------------------------------------- */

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
  /(?:^|\n)\s+at\s+[\w.$<>@/-]+(?:\([^)]*\)|:\d+:\d+)/m,
  /getInfoAsync|readAsStringAsync|deleteAsync|makeDirectoryAsync|copyAsync|createDownloadResumable/i,
  /rejected\.\s*→\s*Caused by/i,
];

export type MediaFallbackKind =
  | "load"
  | "image"
  | "video"
  | "audio"
  | "voice"
  | "open"
  | "download"
  | "photo"
  | "file";

const MEDIA_FALLBACK_COPY: Record<MediaFallbackKind, string> = {
  load: "The media could not be loaded.",
  image: "The media could not be loaded.",
  video: "The video could not be loaded.",
  audio: "The voice note could not be loaded.",
  voice: "The voice note could not be loaded.",
  open: "The media could not be opened.",
  download: "The download failed. Try again.",
  photo: "The photo could not be downloaded.",
  file: "The file could not be opened.",
};

export function mediaFallbackCopy(fallbackKind?: string | null): string {
  const key = (fallbackKind ?? "").trim().toLowerCase() as MediaFallbackKind;
  return MEDIA_FALLBACK_COPY[key] ?? MEDIA_FALLBACK_COPY.load;
}

/** Whether a raw error string leaks internals and must not be shown. */
export function isInternalMediaErrorMessage(text: string): boolean {
  return INTERNAL_MEDIA_ERROR_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Turn any thrown value into copy a person can read: our own friendly errors
 * pass through; raw JS/Expo/Java errors, filesystem paths and stack traces are
 * replaced with a friendly fallback so the UI never prints internals.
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
  if (trimmed && !isInternalMediaErrorMessage(trimmed)) return trimmed;
  return mediaFallbackCopy(fallbackKind);
}
