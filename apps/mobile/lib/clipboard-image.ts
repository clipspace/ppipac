/**
 * What a photo on the system clipboard means for the composer.
 *
 * Android's own text-input paste ("Paste" / the clipboard preview above the
 * keyboard) only works for content types the focused `EditText` advertises. A
 * React Native `TextInput` advertises text only, so the system shows its red
 * "this app does not support pasting images here" toast and never hands the
 * bytes over. Image pastes reach the composer only through the native
 * TextInput event path (`onImagePaste`, from Gboard's clipboard image tap via
 * commitContent or the system Paste menu); this module never reads the
 * clipboard from JS.
 *
 * This module is split:
 *  - the top half is pure (payload in, decision out) and is what the tests pin;
 *  - the bottom half subscribes to native paste events and loads its native
 *    modules lazily so importing the pure half never drags a device module
 *    into a test run.
 */

import type { UploadAsset } from "./types";

/**
 * Ceiling for one pasted photo, in bytes of the decoded image.
 *
 * The server accepts 50 MiB, so this is not a server limit — it is the JS
 * heap. 16 MiB covers any phone photo or screenshot and refuses the freak case
 * with a line instead of an OOM.
 */
export const MAX_CLIPBOARD_IMAGE_BYTES = 16 * 1024 * 1024;

/**
 * One raw observation of the clipboard, in the module's own vocabulary.
 *
 * `image`  — `getImageAsync()` returned data (a `data:` URI, or bare base64).
 * `text`   — no image, but there is text; a `content://` link is common after
 *            copying a file in a file manager, and it cannot be decoded here.
 * `none`   — an empty clipboard, or only something this app ignores.
 * `denied` — the platform refused the read (`SecurityException` on Android).
 * `error`  — the read threw for any other reason (codec, provider, no module).
 */
export type ClipboardPayload =
  | { state: "image"; data: string }
  | { state: "text"; text: string }
  | { state: "none" }
  | { state: "denied" }
  | { state: "error" };

/** Why a paste did not stage anything. Every one of these has a line. */
export type ClipboardRefusal = "empty" | "uri" | "too-large" | "denied" | "unreadable";

/** The image, ready to become an `UploadAsset` once it is on disk. */
export interface ClipboardImage {
  /** Whitespace stripped, no `data:` prefix. */
  base64: string;
  mimeType: string;
  fileName: string;
  /** Decoded size, used for the cap and for the staged chip. */
  byteLength: number;
}

export type ClipboardPaste =
  | ({ kind: "stage" } & ClipboardImage)
  | { kind: "refuse"; reason: ClipboardRefusal; message: string };

/**
 * What the Android native reader hands back. The native half (APK 52+) does
 * the URI discovery, ContentResolver read and cache copy, because only native
 * code can inspect every ClipData item and read the transient `content://`
 * grant before it disappears.
 */
export type ClipboardNativeResult =
  | {
      state: "image";
      uri?: string | null;
      name?: string | null;
      mimeType?: string | null;
      size?: number | null;
    }
  | { state: "text"; text?: string | null }
  | { state: "uri"; uri?: string | null }
  | { state: "too-large"; size?: number | null }
  | { state: "none" }
  | { state: "denied" }
  | { state: "error" };

export type ClipboardNativeAsset =
  | { kind: "asset"; asset: UploadAsset }
  | { kind: "refuse"; reason: ClipboardRefusal; message: string };

/**
 * Native event payload from the composer TextInput's image-paste hooks.
 *
 * It carries the same fields as `pasteImageAsync` (`state`, `uri`, `name`,
 * `mimeType`, `size`, refusal `state`), plus `source` — the URI or clipboard
 * key the native side used for its own duplicate guard — so JS can drop the
 * same paste arriving twice (commitContent + Paste menu) within one window.
 */
export type ClipboardPasteEvent = ClipboardNativeResult & {
  source?: string | null;
  /** SHA-256 of the copied image bytes; dedupes the same tap across URIs. */
  fingerprint?: string | null;
};

/** How recently the same source counts as a duplicate paste, in milliseconds. */
export const IMAGE_PASTE_DEDUPE_MS = 1500;

export interface ImagePasteStamp {
  key: string;
  at: number;
}

/** Stable key for one explicit image-paste event. */
export function imagePasteKey(event: ClipboardPasteEvent): string {
  const fingerprint =
    typeof event.fingerprint === "string" ? event.fingerprint.trim() : "";
  if (fingerprint) return `sha256:${fingerprint}`;
  const source = typeof event.source === "string" ? event.source.trim() : "";
  if (source) return source;
  if (event.state === "image") {
    const uri = typeof event.uri === "string" ? event.uri.trim() : "";
    if (uri) return uri;
  }
  if (event.state === "text") {
    const text = typeof event.text === "string" ? event.text.trim() : "";
    if (text) return text;
  }
  return event.state;
}

/**
 * Decide whether an incoming native image-paste event should be handled.
 *
 * Pure: only image paste outcomes (`image`, `too-large`, `denied`, `error`)
 * are accepted; text/URI/empty states are ignored so ordinary text paste keeps
 * its normal behavior. The same source within `windowMs` is treated as the
 * duplicate callback Gboard/system menus can emit for one tap.
 */
export function acceptImagePasteEvent(
  event: ClipboardPasteEvent | null | undefined,
  previous: ImagePasteStamp | null,
  now: number,
  windowMs: number = IMAGE_PASTE_DEDUPE_MS,
): { accept: boolean; stamp: ImagePasteStamp | null } {
  if (!event || typeof event !== "object") return { accept: false, stamp: previous };
  const state = (event as { state?: unknown }).state;
  if (
    state !== "image" &&
    state !== "too-large" &&
    state !== "denied" &&
    state !== "error"
  ) {
    return { accept: false, stamp: previous };
  }
  const key = imagePasteKey(event);
  if (
    previous &&
    previous.key === key &&
    now >= previous.at &&
    now - previous.at < windowMs
  ) {
    return { accept: false, stamp: previous };
  }
  return { accept: true, stamp: { key, at: now } };
}

/**
 * Native image-paste event → asset/refusal, or null when the event is not an
 * image paste outcome and should not touch the composer.
 */
export function clipboardPasteEventResult(
  event: ClipboardPasteEvent | null | undefined,
  options: { maxBytes?: number } = {},
): ClipboardNativeAsset | null {
  if (!event || typeof event !== "object") return null;
  const state = (event as { state?: unknown }).state;
  if (
    state !== "image" &&
    state !== "too-large" &&
    state !== "denied" &&
    state !== "error"
  ) {
    return null;
  }
  return clipboardNativeResult(event, options);
}

const DATA_URI = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]*)$/i;
const BASE64_ONLY = /^[A-Za-z0-9+/]+={0,2}$/;
const URI_LIKE = /^(content|file|blob):\/\//i;

/** `Base64.DEFAULT` on Android appends a newline; never trust the layout. */
function stripWhitespace(value: string): string {
  return value.replace(/\s+/g, "");
}

/** Decoded byte count of a base64 string, padding accounted for. */
export function base64Bytes(base64: string): number {
  const clean = stripWhitespace(base64);
  if (clean.length === 0) return 0;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/** Bare base64 carries no type; the module's own magic prefixes decide it. */
function sniffMime(base64: string): string {
  if (base64.startsWith("iVBORw0K")) return "image/png";
  if (base64.startsWith("/9j/")) return "image/jpeg";
  return "image/jpeg";
}

/** File extension for a clipboard image MIME; JPEG when the type is unknown. */
export function clipboardExtensionForMime(mimeType: string | null | undefined): string {
  const mime = (mimeType ?? "").toLowerCase().split(";")[0]?.trim() ?? "";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  if (mime === "image/heic" || mime === "image/heif") return "heic";
  if (mime === "image/avif") return "avif";
  if (mime === "image/bmp") return "bmp";
  return "jpeg";
}

function extensionFor(mimeType: string): string {
  return clipboardExtensionForMime(mimeType);
}

/**
 * The URI hiding in clipboard text, or null.
 *
 * Android file managers put the copied file on the clipboard as `text/uri-list`
 * with no `image/*` MIME type at all, so `getImageAsync()` never sees it.
 * Surfacing the URI (rather than reporting an empty clipboard) is what lets
 * the UI say "that is a file link" instead of silently doing nothing.
 */
export function clipboardUriFromText(text: string): string | null {
  const first = text.trim().split(/\s+/)[0] ?? "";
  return URI_LIKE.test(first) ? first : null;
}

/** Keep either half of a `data:` URI before deciding anything else. */
function parseImageData(data: string): { base64: string; mimeType: string } | null {
  const trimmed = data.trim();
  const match = DATA_URI.exec(trimmed);
  if (match) {
    const base64 = stripWhitespace(match[2] ?? "");
    // An empty payload is an empty clipboard, not an unreadable image; callers
    // get the same "no image" line either way.
    if (base64.length > 0 && !BASE64_ONLY.test(base64)) return null;
    return { base64, mimeType: (match[1] ?? "image/jpeg").toLowerCase() };
  }
  const bare = stripWhitespace(trimmed);
  if (!BASE64_ONLY.test(bare)) return null;
  return { base64: bare, mimeType: sniffMime(bare) };
}

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/**
 * Clipboard payload → a staged image or a refusal with its line.
 *
 * Pure: no device, no clock, no network. The composer only ever reports what
 * this returns, so every branch is one short sentence in one place.
 */
export function clipboardPaste(
  payload: ClipboardPayload,
  options: { maxBytes?: number } = {},
): ClipboardPaste {
  const maxBytes = options.maxBytes ?? MAX_CLIPBOARD_IMAGE_BYTES;

  if (payload.state === "none") {
    return {
      kind: "refuse",
      reason: "empty",
      message: "The clipboard has no image.",
    };
  }

  if (payload.state === "text") {
    if (payload.text.trim().length === 0) {
      return {
        kind: "refuse",
        reason: "empty",
        message: "The clipboard has no image.",
      };
    }
    const uri = clipboardUriFromText(payload.text);
    if (uri) {
      return {
        kind: "refuse",
        reason: "uri",
        message:
          "Android put a file link on the clipboard, not an image ppipac can read. Attach it with File instead.",
      };
    }
    return {
      kind: "refuse",
      reason: "empty",
      message: "The clipboard has no image — only text.",
    };
  }

  if (payload.state === "denied") {
    return {
      kind: "refuse",
      reason: "denied",
      message:
        "Android did not let ppipac read the clipboard. Try again, or attach the photo from the gallery.",
    };
  }

  if (payload.state === "error") {
    return {
      kind: "refuse",
      reason: "unreadable",
      message:
        "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
    };
  }

  const parsed = parseImageData(payload.data);
  if (!parsed) {
    return {
      kind: "refuse",
      reason: "unreadable",
      message:
        "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
    };
  }

  const byteLength = base64Bytes(parsed.base64);
  if (byteLength === 0) {
    return {
      kind: "refuse",
      reason: "empty",
      message: "The clipboard has no image.",
    };
  }
  if (byteLength > maxBytes) {
    return {
      kind: "refuse",
      reason: "too-large",
      message: `That clipboard image is ${megabytes(byteLength)}; ppipac pastes up to ${megabytes(maxBytes)}. Use Photo instead.`,
    };
  }

  const ext = extensionFor(parsed.mimeType);
  return {
    kind: "stage",
    base64: parsed.base64,
    mimeType: parsed.mimeType,
    fileName: `clipboard.${ext}`,
    byteLength,
  };
}

/**
 * Native clipboard result → an `UploadAsset` pointing at the cache copy, or a
 * refusal with its line. Pure, so the payload-kind and MIME decisions are
 * pinned by the unit tests without an Android device.
 */
export function clipboardNativeResult(
  result: ClipboardNativeResult,
  options: { maxBytes?: number } = {},
): ClipboardNativeAsset {
  const maxBytes = options.maxBytes ?? MAX_CLIPBOARD_IMAGE_BYTES;

  if (result.state === "image") {
    const uri = (result.uri ?? "").trim();
    if (!URI_LIKE.test(uri)) {
      return {
        kind: "refuse",
        reason: "unreadable",
        message:
          "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
      };
    }
    const size = typeof result.size === "number" && Number.isFinite(result.size) ? result.size : 0;
    if (size > maxBytes) {
      return {
        kind: "refuse",
        reason: "too-large",
        message: `That clipboard image is ${megabytes(size)}; ppipac pastes up to ${megabytes(maxBytes)}. Use Photo instead.`,
      };
    }
    const declared = (result.mimeType ?? "").toLowerCase();
    const mimeType = /^image\//.test(declared) ? declared : "image/jpeg";
    const name = (result.name ?? "").trim() || `clipboard.${clipboardExtensionForMime(mimeType)}`;
    return {
      kind: "asset",
      asset: {
        uri,
        name,
        type: mimeType,
        ...(size > 0 ? { size } : {}),
      },
    };
  }

  if (result.state === "text") {
    const text = result.text ?? "";
    if (text.trim().length === 0) {
      return { kind: "refuse", reason: "empty", message: "The clipboard has no image." };
    }
    if (clipboardUriFromText(text)) {
      return {
        kind: "refuse",
        reason: "uri",
        message:
          "Android put a file link on the clipboard, not an image ppipac can read. Attach it with File instead.",
      };
    }
    return {
      kind: "refuse",
      reason: "empty",
      message: "The clipboard has no image — only text.",
    };
  }

  if (result.state === "uri") {
    return {
      kind: "refuse",
      reason: "uri",
      message:
        "Android put a file link on the clipboard, not an image ppipac can read. Attach it with File instead.",
    };
  }

  if (result.state === "too-large") {
    const size = typeof result.size === "number" && result.size > 0 ? result.size : maxBytes + 1;
    return {
      kind: "refuse",
      reason: "too-large",
      message: `That clipboard image is ${megabytes(size)}; ppipac pastes up to ${megabytes(maxBytes)}. Use Photo instead.`,
    };
  }

  if (result.state === "denied") {
    return {
      kind: "refuse",
      reason: "denied",
      message:
        "Android did not let ppipac read the clipboard. Try again, or attach the photo from the gallery.",
    };
  }

  if (result.state === "error") {
    return {
      kind: "refuse",
      reason: "unreadable",
      message:
        "That clipboard image cannot be read (its app took it back, or the format is unsupported). Attach it from the gallery instead.",
    };
  }

  return { kind: "refuse", reason: "empty", message: "The clipboard has no image." };
}

/* ------------------------------------------------------------------------- *
 * Device half: listen for native paste events. Loaded lazily, so the pure
 * half above can be imported by a test runner that has no React Native.
 * ------------------------------------------------------------------------- */

/**
 * Subscribe to image pastes the Android TextInput captured on an explicit user
 * paste (Gboard clipboard image tap through commitContent, or the system Paste
 * menu). The native side emits only after that action and copies the bytes
 * into `cache/clipboard-paste/`; this function never reads the clipboard.
 *
 * Loaded lazily and optional: iOS/web and older APKs do not have the event or
 * the module, so the result is null and native image paste is simply absent.
 */
export async function subscribeClipboardImagePaste(
  listener: (event: ClipboardPasteEvent) => void,
): Promise<{ remove: () => void } | null> {
  const { Platform } = await import("react-native");
  if (Platform.OS !== "android") return null;
  try {
    const { requireOptionalNativeModule } = await import("expo");
    const native = requireOptionalNativeModule("ClipboardPaste") as {
      addListener?: (
        event: string,
        callback: (payload: ClipboardPasteEvent) => void,
      ) => { remove?: () => void } | undefined;
    } | null;
    if (!native || typeof native.addListener !== "function") return null;
    const subscription = native.addListener("onImagePaste", (payload) => {
      if (payload && typeof payload === "object") listener(payload);
    });
    return {
      remove: () => {
        subscription?.remove?.();
      },
    };
  } catch {
    return null;
  }
}
