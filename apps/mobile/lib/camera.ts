/**
 * Pure helpers for the custom in-app camera (`app/(app)/camera.tsx`).
 *
 * Everything that can be reasoned about without a phone lives here so the
 * screen stays a thin renderer and Vitest can cover the tricky parts:
 * permission/mode state, the recording timer, pinch zoom, and turning a raw
 * `expo-camera` capture into the `UploadAsset` the composer already uploads.
 *
 * The module deliberately imports nothing native. `expo-camera` stays behind
 * the route layer so tests (and the web bundle) never load it.
 */

import type { UploadAsset } from "./types";

/** Longest clip a single recording can produce. */
export const CAMERA_MAX_VIDEO_SECONDS = 60;

/** How often `recordAsync` reports the real recorded duration and size. */
export const CAMERA_PROGRESS_INTERVAL_SECONDS = 0.2;

/** Server upload ceiling (`DEFAULT_MAX_UPLOAD_BYTES`, 50 MiB). */
export const CAMERA_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

/** Capture aspect (portrait 3:4) shared by the preview frame and photo mode. */
export const CAMERA_PREVIEW_ASPECT = 3 / 4;

/** Longest edge kept for a camera photo before upload. */
export const CAMERA_PHOTO_MAX_EDGE = 4096;
/** JPEG quality when a photo has to be downscaled to the cap. */
export const CAMERA_PHOTO_JPEG_QUALITY = 0.92;

/**
 * Fit the 3:4 photo preview box inside the screen so the in-app preview shows
 * exactly what the 4:3 sensor captures (no side cropping, grid matches).
 */
export function cameraFrameSize(
  screenWidth: number,
  screenHeight: number,
): { width: number; height: number } {
  const width = Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 0;
  const height = Number.isFinite(screenHeight) && screenHeight > 0 ? screenHeight : 0;
  const fittedWidth = Math.min(width, height * CAMERA_PREVIEW_ASPECT);
  return {
    width: Math.max(0, Math.round(fittedWidth)),
    height: Math.max(0, Math.round(fittedWidth / CAMERA_PREVIEW_ASPECT)),
  };
}

/**
 * Pick the best 4:3 still-picture size the device advertises for the camera,
 * capped at `maxEdge`. Android returns pixel sizes like `4000x3000`; iOS
 * presets are handled separately (the default `Photo` preset is 4:3 already).
 * Returns `null` when no usable 4:3 size is listed.
 */
export function pickCameraPictureSize(
  sizes: readonly string[],
  maxEdge = CAMERA_PHOTO_MAX_EDGE,
): string | null {
  const cap = Number.isFinite(maxEdge) && maxEdge > 0 ? maxEdge : CAMERA_PHOTO_MAX_EDGE;
  let best: { raw: string; max: number; area: number } | null = null;
  for (const raw of sizes) {
    const match = /^(\d+)x(\d+)$/i.exec(raw.trim());
    if (!match) continue;
    const width = Number.parseInt(match[1] ?? "", 10);
    const height = Number.parseInt(match[2] ?? "", 10);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      continue;
    }
    const long = Math.max(width, height);
    const short = Math.min(width, height);
    if (long > cap) continue;
    // 4:3 within a small tolerance (some sensors report 4032x3024, etc.).
    if (Math.abs(long / short - 4 / 3) > 0.03) continue;
    const area = width * height;
    if (!best || area > best.area) {
      best = { raw: raw.trim(), max: long, area };
    }
  }
  return best?.raw ?? null;
}

/**
 * Resize action for a camera photo whose longest edge exceeds the cap.
 * `null` means the photo can be uploaded as captured.
 */
export function cameraPhotoResizeTarget(
  width: number | undefined,
  height: number | undefined,
  maxEdge = CAMERA_PHOTO_MAX_EDGE,
): { width?: number; height?: number } | null {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const cap = Number.isFinite(maxEdge) && maxEdge > 0 ? maxEdge : CAMERA_PHOTO_MAX_EDGE;
  if (Math.max(width, height) <= cap) return null;
  return width >= height ? { width: cap } : { height: cap };
}

/** Map a system-camera upload asset into the in-app review capture shape. */
export function uploadAssetToCameraCapture(asset: UploadAsset): CameraCapture {
  return {
    uri: asset.uri,
    mimeType: asset.type || "image/jpeg",
    fileName: asset.name || `photo-${Date.now()}.jpg`,
    ...(typeof asset.width === "number" ? { width: asset.width } : {}),
    ...(typeof asset.height === "number" ? { height: asset.height } : {}),
    ...(typeof asset.size === "number" ? { fileSize: asset.size } : {}),
  };
}

export interface CameraLensInfo {
  deviceType: string;
  localizedName?: string;
}

export interface CameraLensChip {
  id: "wide" | "ultraWide";
  deviceType: string;
  /** Short on-screen label such as `1×` / `0.5×`. */
  label: string;
  /** Translation key for the accessible lens name. */
  accessibilityKey: "camera.lensWide" | "camera.lensUltraWide";
}

/**
 * Whether this platform/facing pair can expose lens choices. iOS uses the
 * native lens discovery for both cameras; Android only supports the back
 * ultra-wide lens through our expo-camera patch.
 */
export function shouldLoadCameraLenses(
  platform: string,
  facing: string,
): boolean {
  if (platform === "ios") return true;
  if (platform === "android") return facing === "back";
  return false;
}

/**
 * Pick the wide + ultra-wide chips from expo-camera's lens list. Telephoto and
 * unknown lenses are ignored; no chips means the device has no extra lens.
 */
export function cameraLensChips(
  lenses: readonly CameraLensInfo[],
): CameraLensChip[] {
  let wide: string | null = null;
  let ultraWide: string | null = null;
  for (const lens of lenses) {
    const deviceType = lens?.deviceType?.trim();
    if (!deviceType) continue;
    const normalized = deviceType.toLowerCase();
    if (
      (normalized.includes("ultrawide") ||
        normalized.includes("ultra-wide")) &&
      !ultraWide
    ) {
      ultraWide = deviceType;
    } else if (
      (normalized.includes("wideangle") ||
        normalized.includes("wide-angle") ||
        normalized === "back-wide") &&
      !wide
    ) {
      wide = deviceType;
    }
  }
  const chips: CameraLensChip[] = [];
  if (ultraWide) {
    chips.push({
      id: "ultraWide",
      deviceType: ultraWide,
      label: "0.5×",
      accessibilityKey: "camera.lensUltraWide",
    });
  }
  if (wide) {
    chips.push({
      id: "wide",
      deviceType: wide,
      label: "1×",
      accessibilityKey: "camera.lensWide",
    });
  }
  return chips;
}

/** A file larger than the server limit cannot be uploaded; catch it early. */
export function isCameraCaptureTooLarge(sizeBytes: number | undefined): boolean {
  return (
    typeof sizeBytes === "number" &&
    Number.isFinite(sizeBytes) &&
    sizeBytes > CAMERA_UPLOAD_MAX_BYTES
  );
}

/** Pinch scale → zoom fraction is logarithmic so 2× feels like a 2× lens. */
const ZOOM_PINCH_SENSITIVITY = 0.35;

export type CameraModeChoice = "photo" | "video";
export type CameraFlashChoice = "off" | "auto" | "on";

/**
 * What the camera screen should render for the camera permission:
 * - `unsupported` — web; the composer falls back to the system picker.
 * - `checking` — the hook has not returned the first status yet.
 * - `granted` — the live preview can mount.
 * - `request` — the OS can still show its prompt; show the explainer + Allow.
 * - `blocked` — only Settings can change it now.
 */
export type CameraAccessState =
  | "unsupported"
  | "checking"
  | "granted"
  | "request"
  | "blocked";

export function cameraAccessState(input: {
  platform: string;
  status?: string | null;
  canAskAgain?: boolean;
}): CameraAccessState {
  if (input.platform === "web") return "unsupported";
  if (!input.status) return "checking";
  if (input.status === "granted") return "granted";
  if (input.canAskAgain) return "request";
  return "blocked";
}

/**
 * The next photo flash step on the shutter button: off → auto → on → off.
 * Torch in video mode is a separate boolean toggle because expo-camera keeps
 * `flash` (picture flash) and `enableTorch` (continuous light) apart.
 */
export function nextCameraFlash(flash: CameraFlashChoice): CameraFlashChoice {
  if (flash === "off") return "auto";
  if (flash === "auto") return "on";
  return "off";
}

/** Moving between photo and video is only safe when nothing is recording. */
export function canSwitchCameraMode(input: {
  recording: boolean;
  capturing: boolean;
}): boolean {
  return !input.recording && !input.capturing;
}

/** Clamp a zoom value to the `CameraView` range 0..1; junk becomes 0. */
export function clampCameraZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 0;
  if (zoom >= 1) return 1;
  return zoom;
}

/**
 * A pinch gesture's `scale` (1 = no change) applied on top of the zoom the
 * pinch started at. Pure and worklet-safe so the gesture can call it directly.
 */
export function zoomFromPinch(base: number, scale: number): number {
  "worklet";
  const safeBase = Number.isFinite(base) ? Math.min(1, Math.max(0, base)) : 0;
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const next = safeBase + Math.log2(safeScale) * ZOOM_PINCH_SENSITIVITY;
  return Math.min(1, Math.max(0, next));
}

/**
 * Recording clock: `0:00` … `1:00`, floored to the second so the timer never
 * shows a second that has not finished yet. Bad input reads `0:00`.
 */
export function formatRecordingTime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return "0:00";
  }
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`
    : `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** Seconds elapsed since `startedAt`, never negative or NaN. */
export function recordingElapsed(startedAtMs: number, nowMs: number): number {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, (nowMs - startedAtMs) / 1000);
}

/** Recording elapsed as a 0..1 fraction of the maximum clip length. */
export function recordingProgress(
  seconds: number,
  maxSeconds = CAMERA_MAX_VIDEO_SECONDS,
): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const max = Number.isFinite(maxSeconds) && maxSeconds > 0 ? maxSeconds : CAMERA_MAX_VIDEO_SECONDS;
  return Math.min(1, seconds / max);
}

/**
 * Duration of a finished recording. Prefer the recorder's own progress
 * sample (real media time); otherwise fall back to wall-clock stop minus
 * start, where `stoppedAtMs` was captured when `recordAsync` resolved and
 * must not include a later slow file stat. Clamped to 0..maxSeconds.
 */
export function recordingDurationSeconds(input: {
  reportedSeconds?: number;
  startedAtMs: number;
  stoppedAtMs: number;
  maxSeconds?: number;
}): number {
  const max =
    typeof input.maxSeconds === "number" &&
    Number.isFinite(input.maxSeconds) &&
    input.maxSeconds > 0
      ? input.maxSeconds
      : CAMERA_MAX_VIDEO_SECONDS;
  const reported = input.reportedSeconds;
  const raw =
    typeof reported === "number" && Number.isFinite(reported) && reported > 0
      ? reported
      : recordingElapsed(input.startedAtMs, input.stoppedAtMs);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(max, raw);
}

/**
 * Whether a progress sample should abort an in-flight recording once because
 * it exceeds the upload ceiling. `alreadyAborting` keeps repeated progress
 * events from calling `stopRecording` more than once.
 */
export function shouldAbortRecordingForSize(
  sizeBytes: number | undefined,
  alreadyAborting: boolean,
): boolean {
  return !alreadyAborting && isCameraCaptureTooLarge(sizeBytes);
}

/**
 * Temp file URI a discarded capture may be cleaned up at, or `null` when
 * there is nothing safe to delete. Only local `file://` captures live on disk
 * for us to own; web blob/data URIs, content URIs and empty values are left
 * untouched. Never call this for an asset already handed to the composer.
 */
export function cleanupUriForDiscardedCapture(
  uri: string | null | undefined,
): string | null {
  const trimmed = typeof uri === "string" ? uri.trim() : "";
  if (!trimmed || !trimmed.startsWith("file://")) return null;
  return trimmed;
}

/**
 * The capture shape shared by photo and video results. Mirrors the useful
 * fields of an ImagePicker asset (`uri`, `width`, `height`, `mimeType`,
 * `fileName`, `fileSize`, `duration`) while staying independent of any picker
 * package; `captureToUploadAsset` turns it into the composer's `UploadAsset`.
 */
export interface CameraCapture {
  uri: string;
  width?: number;
  height?: number;
  mimeType: string;
  fileName: string;
  fileSize?: number;
  /** Seconds, videos only. */
  duration?: number;
}

export interface CameraCapturedPictureLike {
  uri: string;
  width?: number;
  height?: number;
  format?: string;
}

export interface CameraRecordedVideoLike {
  uri: string;
  fileSize?: number;
}

/** Map a `takePictureAsync` result to a JPEG capture (PNG only on web). */
export function photoCapture(
  picture: CameraCapturedPictureLike,
  nowMs: number,
): CameraCapture {
  const png = picture.format?.toLowerCase() === "png";
  const mimeType = png ? "image/png" : "image/jpeg";
  const extension = png ? "png" : "jpg";
  const stamp = Number.isFinite(nowMs) ? Math.max(0, Math.round(nowMs)) : Date.now();
  return {
    uri: picture.uri,
    ...(typeof picture.width === "number" ? { width: picture.width } : {}),
    ...(typeof picture.height === "number" ? { height: picture.height } : {}),
    mimeType,
    fileName: `photo-${stamp}.${extension}`,
  };
}

/**
 * Camera recording output: Android writes `.mp4`, iOS writes `.mov`. Keep the
 * container the camera actually produced so the server receives honest bytes,
 * falling back to mp4 when the URI has no known extension.
 */
export function videoCapture(
  recording: CameraRecordedVideoLike,
  nowMs: number,
  durationSeconds: number,
): CameraCapture {
  const path = recording.uri.split(/[?#]/, 1)[0] ?? recording.uri;
  const match = /\.([A-Za-z0-9]+)$/.exec(path);
  const rawExtension = match?.[1]?.toLowerCase();
  const extension =
    rawExtension === "mov" || rawExtension === "webm" ? rawExtension : "mp4";
  const mimeType =
    extension === "mov"
      ? "video/quicktime"
      : extension === "webm"
        ? "video/webm"
        : "video/mp4";
  const stamp = Number.isFinite(nowMs) ? Math.max(0, Math.round(nowMs)) : Date.now();
  const duration =
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : 0;
  return {
    uri: recording.uri,
    mimeType,
    fileName: `video-${stamp}.${extension}`,
    ...(typeof recording.fileSize === "number" && recording.fileSize > 0
      ? { fileSize: recording.fileSize }
      : {}),
    duration,
  };
}

/**
 * Hand the existing composer/upload path exactly the shape it expects:
 * `uri`, `name` (with an extension) and `type` (MIME), plus `size` when known.
 */
export function captureToUploadAsset(capture: CameraCapture): UploadAsset {
  const durationMs =
    capture.duration !== undefined &&
    Number.isFinite(capture.duration) &&
    capture.duration > 0
      ? Math.round(capture.duration * 1000)
      : undefined;
  return {
    uri: capture.uri,
    name: capture.fileName,
    type: capture.mimeType,
    ...(capture.fileSize !== undefined && capture.fileSize > 0
      ? { size: capture.fileSize }
      : {}),
    ...(capture.width !== undefined && capture.width > 0
      ? { width: capture.width }
      : {}),
    ...(capture.height !== undefined && capture.height > 0
      ? { height: capture.height }
      : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };
}
