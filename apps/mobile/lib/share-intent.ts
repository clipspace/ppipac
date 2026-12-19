/**
 * The share sheet's landing zone, kept pure so it can be tested in Node.
 *
 * Android hands another app's file to ppipac as a `content://` URI (or a
 * `file://` path); the JS flow copies it into the cache, parks it here under
 * the chat the person picked, and the composer of that chat takes it once on
 * mount. Nothing is uploaded before a chat is chosen, so cancelling the share
 * costs nothing.
 */

import type { MediaKind } from "@ppipac/contracts";
import type { ShareIntent, ShareIntentFile } from "expo-share-intent";

import type { AuthStatus } from "./auth-route";
import type { UploadAsset } from "./types";

/** One entry as `expo-sharing`'s Android receiver returns it. */
export interface SharedPayloadLike {
  value: string;
  shareType: string;
  mimeType?: string;
}

/**
 * The structured payload from ppipac's `ShareIntent` native module. Files use
 * the same entry shape as the expo-sharing fallback; text is already combined
 * from EXTRA_TEXT, EXTRA_SUBJECT (as a fallback), and ClipData text items.
 */
export interface SharedNativePayload {
  files?: readonly SharedPayloadLike[] | null;
  text?: string | null;
}

/** The trimmed message body, or null when there is only whitespace. */
export function normalizeSharedText(
  text: string | null | undefined,
): string | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** A file waiting for the chat that will upload it. */
export interface SharedStash {
  chatId: string;
  assets: UploadAsset[];
}

/** What the share screen is about to send once a chat is picked. */
export interface SharedSendPlan {
  text: string | null;
  assets: UploadAsset[];
  hasContent: boolean;
}

/**
 * Decide what a share carries: trimmed text, files, or both. Whitespace-only
 * text counts as no text; long text and URLs are kept intact for sending.
 */
export function planSharedSend(input: {
  text?: string | null;
  assets?: readonly UploadAsset[] | null;
}): SharedSendPlan {
  const text = normalizeSharedText(input.text);
  const assets = [...(input.assets ?? [])];
  return {
    text,
    assets,
    hasContent: text !== null || assets.length > 0,
  };
}

/**
 * One pending share at a time: the share sheet opens one target and the person
 * picks one chat. A newer share replaces an older one instead of merging two
 * unrelated batches.
 */
let stash: SharedStash | null = null;

/** The file extension a MIME type deserves when Android sent no name. */
function extensionForMime(mime: string): string {
  const type = mime.toLowerCase();
  if (type.includes("jpeg")) return "jpg";
  if (type.includes("png")) return "png";
  if (type.includes("webp")) return "webp";
  if (type.includes("gif")) return "gif";
  if (type.includes("mp4")) return "mp4";
  if (type.includes("webm")) return "webm";
  if (type.includes("quicktime")) return "mov";
  if (type.includes("mpeg")) return "mp3";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  if (type.includes("pdf")) return "pdf";
  if (type.includes("zip")) return "zip";
  return "bin";
}

/**
 * A file name from the shared URI, or an extension matching the MIME when the
 * URI is a bare provider id (Android media URIs look like `.../media/1001`).
 */
function fileNameFromSharedUri(
  uri: string,
  mimeType: string,
  index: number,
): string {
  const clean = uri.split(/[?#]/)[0] ?? uri;
  const last = clean.slice(clean.lastIndexOf("/") + 1);
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // Keep the raw segment when it is not percent-encoded.
  }
  if (decoded && /\.[a-zA-Z0-9]{1,8}$/.test(decoded)) return decoded;
  return `shared-${index + 1}.${extensionForMime(mimeType)}`;
}

/**
 * Normalize the payloads from Expo's native Android share receiver into the
 * same shape the share screen already consumes.
 *
 * The native receiver reports files by `content://` (or `file://`) URI plus a
 * MIME type; the name is reconstructed from the URI when it carries one, and
 * otherwise gets an extension matching the type. Text payloads are kept as
 * text so the share screen can send them as a normal message.
 */
export function shareIntentFromPayloads(
  payloads: readonly SharedPayloadLike[] | null | undefined,
): ShareIntent {
  const files: ShareIntentFile[] = [];
  const texts: string[] = [];
  for (const payload of payloads ?? []) {
    const value = typeof payload?.value === "string" ? payload.value : "";
    if (!value) continue;
    const shareType = (payload.shareType ?? "").toLowerCase();
    if (shareType === "text" || shareType === "url") {
      texts.push(value);
      continue;
    }
    const mimeType = payload.mimeType?.trim() || "application/octet-stream";
    files.push({
      path: value,
      mimeType,
      fileName: fileNameFromSharedUri(value, mimeType, files.length),
      size: null,
      width: null,
      height: null,
      duration: null,
    });
  }
  const text = normalizeSharedText(texts.join("\n"));
  const isMedia =
    files.length > 0 &&
    files.every(
      (file) =>
        file.mimeType.startsWith("image/") ||
        file.mimeType.startsWith("video/"),
    );
  return {
    files: files.length > 0 ? files : null,
    text,
    webUrl: null,
    type:
      files.length > 0
        ? isMedia
          ? "media"
          : "file"
        : text
          ? "text"
          : null,
  };
}

/**
 * Normalize the structured payload from ppipac's `ShareIntent` module: files
 * and text together, so a text+file share is not reduced to one of them.
 */
export function shareIntentFromSharedPayload(
  payload: SharedNativePayload | null | undefined,
): ShareIntent {
  const fromFiles = shareIntentFromPayloads(payload?.files ?? []);
  const text = normalizeSharedText(payload?.text) ?? fromFiles.text;
  const files = fromFiles.files;
  const isMedia =
    files !== null &&
    files.length > 0 &&
    files.every(
      (file) =>
        file.mimeType.startsWith("image/") ||
        file.mimeType.startsWith("video/"),
    );
  return {
    files,
    text,
    webUrl: null,
    type:
      files !== null && files.length > 0
        ? isMedia
          ? "media"
          : "file"
        : text
          ? "text"
          : null,
  };
}

/** Whether a share intent carries anything the share screen can show. */
export function shareIntentHasContent(intent: ShareIntent): boolean {
  return Boolean(
    intent.text || intent.webUrl || (intent.files && intent.files.length > 0),
  );
}

/**
 * The `ShareIntentFile` list as the uploader's asset shape.
 *
 * Android sometimes reports a null name or size even though the types say
 * otherwise, so both are treated as optional and the name falls back to an
 * extension that matches the MIME. Files without a URI are dropped: there is
 * nothing to upload.
 */
export function sharedAssetsFromFiles(
  files: readonly ShareIntentFile[] | null | undefined,
): UploadAsset[] {
  if (!files || files.length === 0) return [];
  const assets: UploadAsset[] = [];
  for (const [index, file] of files.entries()) {
    const uri = file.path?.trim();
    if (!uri) continue;
    const type = file.mimeType?.trim() || "application/octet-stream";
    const name =
      file.fileName?.trim() ||
      `shared-${index + 1}.${extensionForMime(type)}`;
    const size =
      typeof file.size === "number" && Number.isFinite(file.size) && file.size >= 0
        ? file.size
        : undefined;
    assets.push({ uri, name, type, ...(size !== undefined ? { size } : {}) });
  }
  return assets;
}

/**
 * Whether the share UI can activate in this build.
 *
 * The JS ships over OTA independently of the APK, so a bundle with the share
 * screen can run on an APK that predates the native module (APK 38). The
 * answer is a pure function of the platform and the module lookup so both
 * cases are testable without Expo.
 */
export function shareIntentEnabled(input: {
  platform: string;
  nativeModule: unknown;
}): boolean {
  return input.platform !== "web" && Boolean(input.nativeModule);
}

/** Park prepared assets for one chat; a new share replaces the old one. */
export function stashSharedAssets(chatId: string, assets: UploadAsset[]): void {
  const id = chatId.trim();
  if (!id || assets.length === 0) {
    stash = null;
    return;
  }
  stash = { chatId: id, assets: [...assets] };
}

/** What is waiting, without consuming it. */
export function peekSharedAssets(): SharedStash | null {
  return stash ? { chatId: stash.chatId, assets: [...stash.assets] } : null;
}

/** Drop everything; used when the share is cancelled or picked. */
export function clearSharedAssets(): void {
  stash = null;
}

/**
 * Take the assets waiting for this chat, if any.
 *
 * The chat id is the guard that keeps a share from leaking into whichever
 * conversation happens to open next: a mismatch leaves the stash untouched.
 */
export function takeSharedAssets(chatId: string): UploadAsset[] {
  if (!stash || stash.chatId !== chatId.trim()) return [];
  const assets = stash.assets;
  stash = null;
  return assets;
}

/**
 * What the composer should upload on mount: explicit `initialAssets` win (a
 * parent or a test can hand them over), otherwise the share stash for this
 * chat is taken exactly once.
 */
export function initialUploadQueue(
  initialAssets: UploadAsset[] | undefined,
  chatId: string,
): UploadAsset[] {
  if (initialAssets && initialAssets.length > 0) return initialAssets;
  return takeSharedAssets(chatId);
}

/** The glyph a staged attachment shows; documents are no longer drawn as photos. */
export function stagedGlyph(
  kind: MediaKind | undefined,
): "image" | "video" | "audio" | "document" {
  if (kind === "video") return "video";
  if (kind === "audio") return "audio";
  if (kind === "document") return "document";
  return "image";
}

/**
 * Where a pending share should go, given the current auth status and route.
 *
 * The payload itself lives in the native share receiver until the share screen
 * is closed or a chat is picked, so "wait" never clears it: signing in,
 * unlocking, connecting a server or opening the offline session re-evaluates
 * this and opens the share screen once the workspace is unlocked.
 */
export type ShareIntentRouteAction =
  | { kind: "idle" }
  | { kind: "open"; href: "/share" }
  | {
      kind: "wait";
      reason: Exclude<AuthStatus, "unlocked">;
      /** The surface that resolves the wait before the share can open. */
      surface: "login" | "unlock" | "setup" | "offline" | "boot";
    };

/** Whether the router pathname is already the share screen. */
export function isShareRoute(pathname: string): boolean {
  const clean = pathname.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
  return clean === "/share";
}

export function decideShareIntentRoute(input: {
  hasShareIntent: boolean;
  status: AuthStatus;
  pathname: string;
}): ShareIntentRouteAction {
  if (!input.hasShareIntent) return { kind: "idle" };
  if (input.status === "unlocked") {
    return isShareRoute(input.pathname)
      ? { kind: "idle" }
      : { kind: "open", href: "/share" };
  }
  switch (input.status) {
    case "signed_out":
      return { kind: "wait", reason: "signed_out", surface: "login" };
    case "locked":
      return { kind: "wait", reason: "locked", surface: "unlock" };
    case "needs_setup":
      return { kind: "wait", reason: "needs_setup", surface: "setup" };
    case "restore_failed":
      return { kind: "wait", reason: "restore_failed", surface: "offline" };
    case "booting":
      return { kind: "wait", reason: "booting", surface: "boot" };
  }
}

/**
 * The one-line notice an auth/offline screen shows while a share waits for it.
 * Returns null once the workspace is unlocked (the share screen is opening).
 */
export function pendingShareNotice(status: AuthStatus): string | null {
  switch (status) {
    case "signed_out":
      return "You shared something to ppipac. Sign in to finish sending it.";
    case "locked":
      return "You shared something to ppipac. Unlock to finish sending it.";
    case "restore_failed":
      return "A shared item is waiting. Continue offline or try again and it will open.";
    case "needs_setup":
      return "A shared item is waiting. Choose your server to continue.";
    default:
      return null;
  }
}

const SYNTHETIC_SHARE_LINK =
  /^(?:ppipac:\/\/|\/)?expo-sharing\/?(?:[?#].*)?$/i;

/**
 * Expo Sharing rewrites a share intent into the synthetic
 * `ppipac://expo-sharing` link so the app opens its default route.
 *
 * On a cold start that link must become `/` so Entry applies the normal auth
 * gate (login, unlock, setup or the offline gate) and ShareIntentGate opens
 * the pending share once unlocked. When the app is already alive, return null
 * so expo-router ignores the link entirely instead of navigating away from
 * the screen the person was on; the share gate handles the new payload.
 */
export function redirectShareSystemPath(event: {
  path: string;
  initial: boolean;
}): string | null {
  const path = event.path.trim();
  if (!SYNTHETIC_SHARE_LINK.test(path)) return event.path;
  return event.initial ? "/" : null;
}
